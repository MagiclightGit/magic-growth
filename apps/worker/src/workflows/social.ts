import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { auth, catalog, studio, type Database } from '@guangmo/database';
import { BundleSocial, BundleError } from '@guangmo/agent';
import { socialPlatform } from '@guangmo/contracts';
const {
  socialJobs: j,
  socialTeams: t,
  studioVideos: v,
  studioVideoRevisions: r,
} = studio;
type Job = typeof j.$inferSelect;
async function source(db: Database, job: Job) {
  const { user: u } = auth,
    { products: p, productMembers: m } = catalog;
  const [row] = await db
    .select({ url: r.mediaUrl, qc: v.qcReport })
    .from(v)
    .innerJoin(r, and(eq(r.videoId, v.id), eq(v.currentRevisionId, r.id)))
    .innerJoin(p, eq(p.id, v.product))
    .innerJoin(u, eq(u.id, job.actor))
    .leftJoin(m, and(eq(m.productId, p.id), eq(m.userId, u.id)))
    .where(
      and(
        eq(v.id, job.videoId),
        eq(r.id, job.revisionId),
        eq(v.product, job.product),
        eq(p.archived, false),
        eq(u.disabled, false),
        sql`(${u.role} = 'admin' or (${u.role} = 'operator' and ${m.userId} is not null))`,
        eq(v.factStale, false),
        eq(v.productionState, 'ready'),
        eq(r.renderStatus, 'ready'),
        sql`${v.editorialStatus} <> 'rejected'`,
      ),
    );
  return row?.qc?.passed === false ? null : row?.url;
}
async function execute(
  db: Database,
  client: BundleSocial,
  job: Job,
  teamId: string,
) {
  const key = `growth-${job.id}`;
  const save = (
    status: string,
    error: string | null = null,
    extra: Partial<Job> = {},
  ) =>
    db
      .update(j)
      .set({
        status,
        error,
        nextAt: new Date(Date.now() + (status === 'unknown' ? 300000 : 30000)),
        ...extra,
      })
      .where(
        and(
          eq(j.id, job.id),
          eq(j.nextAt, job.nextAt),
          eq(j.status, job.status),
        ),
      );
  if (!socialPlatform.safeParse(job.platform).success)
    return save('failed', '平台未开放');
  // After crossing the submission boundary only reconcile. Never blind-retry an ambiguous POST.
  if (job.status !== 'uploading') {
    try {
      const post = await client.lookup(key);
      if (
        post.teamId !== teamId ||
        post.referenceKey !== key ||
        (job.postId && job.postId !== post.id)
      )
        return save('unknown', '回执与当前任务不匹配');
      if (post.status === 'POSTED') {
        const link = post.externalData?.[job.platform]?.permalink;
        return save('posted', null, {
          postId: post.id,
          url: link?.startsWith('https://') ? link : null,
        });
      }
      if (['ERROR', 'DELETED'].includes(post.status))
        return save(
          'failed',
          `Bundle Social: ${post.status}，请检查账号授权和视频规格`,
          { postId: post.id },
        );
      return save('pending', null, { postId: post.id });
    } catch {
      return save('unknown', '待核实平台回执，系统只查单，不重复发布');
    }
  }
  let submitting = false;
  if (job.platform !== 'YOUTUBE' && !job.content.caption.trim())
    return save('failed', '缺少发布文案，请补充文案后重新提交');
  try {
    const url = await source(db, job);
    if (!url?.startsWith('https://'))
      return save('failed', '产品授权、成片或版本已失效');
    const matches = async () => {
      const accounts = (await client.accounts(teamId)).filter(
        (a) => a.platform === job.platform,
      );
      const account = accounts[0];
      if (accounts.length !== 1 || account?.account !== job.account)
        return false;
      if (!job.teamId) return true;
      if (!account.identity) return false;
      const slots = studio.socialSlots;
      const [owner] = await db
        .select({ id: slots.id })
        .from(slots)
        .where(
          and(
            eq(slots.teamId, teamId),
            eq(slots.product, job.product),
            eq(slots.platform, job.platform),
            eq(slots.identity, account.identity),
          ),
        );
      return Boolean(owner);
    };
    if (!(await matches())) return save('failed', '产品账号已变更或解绑');
    const upload = await client.upload(teamId, url);
    const content = { ...job.content };
    if (content.coverUrl)
      content.coverUrl = await client.uploadCover(teamId, content.coverUrl);
    if (!(await matches()) || (await source(db, job)) !== url)
      return save('failed', '提交前账号、授权或版本已变更');
    const result = await save('pending');
    if (!result.rowCount) return;
    submitting = true;
    const post = await client.publish(
      teamId,
      key,
      job.platform,
      content,
      upload,
    );
    await db
      .update(j)
      .set({ postId: post.id })
      .where(and(eq(j.id, job.id), eq(j.status, 'pending')));
  } catch (error) {
    if (submitting) {
      if (
        error instanceof BundleError &&
        [400, 401, 403, 422].includes(error.status)
      )
        await db
          .update(j)
          .set({ status: 'failed', error: error.message })
          .where(and(eq(j.id, job.id), eq(j.status, 'pending')));
      return;
    }
    return save(
      'failed',
      error instanceof BundleError
        ? error.message
        : '账号检查或视频上传失败，请检查成片链接',
    );
  }
}
export async function reconcileSocial(db: Database, key?: string) {
  if (!key) return;
  const client = new BundleSocial(key);
  const rows = await db
    .select({ job: j, teamId: sql<string>`coalesce(${j.teamId}, ${t.teamId})` })
    .from(j)
    .innerJoin(t, eq(j.product, t.product))
    .where(
      and(
        inArray(j.status, ['queued', 'uploading', 'pending', 'unknown']),
        lte(j.nextAt, new Date()),
      ),
    )
    .orderBy(j.nextAt)
    .limit(8);
  await Promise.all(
    rows.map(async ({ job, teamId }) => {
      const [claimed] = await db
        .update(j)
        .set({
          nextAt: new Date(Date.now() + 180000),
          status: job.status === 'queued' ? 'uploading' : job.status,
        })
        .where(
          and(
            eq(j.id, job.id),
            eq(j.status, job.status),
            lte(j.nextAt, new Date()),
          ),
        )
        .returning();
      if (claimed) await execute(db, client, claimed, teamId);
    }),
  );
}
