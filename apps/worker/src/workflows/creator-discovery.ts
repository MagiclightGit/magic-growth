import { and, asc, eq, isNull, like, sql } from 'drizzle-orm';
import {
  inferCreatorType,
  youtubeEmailTarget,
  type CreatorEngagement,
} from '@guangmo/contracts';
import {
  collectYouTubeCreatorsUntilTarget,
  discoverYouTubeContacts,
  searchYouTubePage,
} from '@guangmo/agent/youtube';
import { outreach, type Database } from '@guangmo/database';
import { hasWriteAccess } from './outreach.js';

const { creators, discoveryRules: rules, discoveryRuns: runs } = outreach;
const targetProduct = 'MagicTattoo';
const searchLimit = 80;
const unitLimit = 8000;
const quotaDay = sql`to_char(clock_timestamp() at time zone 'America/Los_Angeles', 'YYYY-MM-DD')`;
const targetWindow = sql<string>`'email-target:' || to_char(now() at time zone 'Asia/Shanghai', 'YYYY-MM-DD') || ':'`;

function campaignRuns(db: Pick<Database, 'select'>) {
  return db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.product, targetProduct),
        like(runs.window, sql`${targetWindow} || '%'`),
      ),
    )
    .orderBy(asc(runs.createdAt), asc(runs.id));
}

async function reserveQuota(db: Database, searches: number, units: number) {
  const budget = outreach.discoveryBudget;
  const [reserved] = await db
    .insert(budget)
    .values({ quotaDay, searches, units })
    .onConflictDoUpdate({
      target: budget.quotaDay,
      set: {
        searches: sql`${budget.searches} + ${searches}`,
        units: sql`${budget.units} + ${units}`,
      },
      setWhere: sql`${budget.searches} + ${searches} <= ${searchLimit} and ${budget.units} + ${units} <= ${unitLimit}`,
    })
    .returning({ day: budget.quotaDay });
  return Boolean(reserved);
}

export async function reconcileCreatorDiscovery(db: Database) {
  const goal = youtubeEmailTarget(process.env.YOUTUBE_DISCOVERY_EMAIL_TARGET);
  const localTime = sql`now() at time zone (${rules.settings}->>'timezone')`;
  const dailyWindow = sql`'daily:' || to_char(${localTime}, 'YYYY-MM-DD')`;
  await db.execute(sql`
    insert into ${runs} (product, rule_id, actor_id, "window", snapshot)
    select ${rules.product}, ${rules.id}, ${rules.actorId}, ${dailyWindow},
      ${rules.settings} || jsonb_build_object('id', ${rules.id}, 'revision', ${rules.revision})
    from ${rules}
    where (${rules.settings}->>'enabled')::boolean
      and (${goal} = 0 or ${rules.product} <> ${targetProduct})
      and (${localTime})::time >= make_time(
        (${rules.settings}->>'hour')::integer, (${rules.settings}->>'minute')::integer, 0)
      and not exists (select 1 from ${runs}
        where ${runs.ruleId} = ${rules.id} and ${runs.window} = ${dailyWindow})
    order by ${rules.id}
    limit 100
    on conflict (rule_id, "window") do nothing
  `);
  await db.transaction(async (tx) => {
    const {
      rows: [lock],
    } = await tx.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext('outreach-creator-discovery')) as acquired`,
    );
    if (!lock?.acquired) return;
    const history = goal ? await campaignRuns(tx) : [];
    const addedToday = history.reduce(
      (sum, run) => sum + (run.result?.added ?? 0),
      0,
    );
    if (
      goal &&
      addedToday < goal &&
      !history.some(({ status }) => status === 'queued')
    ) {
      const [budget] = await tx
        .select()
        .from(outreach.discoveryBudget)
        .where(eq(outreach.discoveryBudget.quotaDay, quotaDay));
      if (
        (!budget ||
          (budget.searches < searchLimit && budget.units <= unitLimit - 2)) &&
        !history.some(
          ({ result }) => result?.stopReason === 'YouTube 项目配额受限',
        )
      ) {
        const candidates = await tx
          .select()
          .from(rules)
          .where(
            and(
              eq(rules.product, targetProduct),
              sql`(${rules.settings}->>'enabled')::boolean and
          (${localTime})::time >= make_time(
            (${rules.settings}->>'hour')::integer, (${rules.settings}->>'minute')::integer, 0)`,
            ),
          );
        const eligible = candidates
          .map((rule) => ({
            rule,
            passes: history.filter(
              (run) =>
                run.ruleId === rule.id &&
                run.snapshot.revision === rule.revision,
            ),
          }))
          .filter(({ passes }) => {
            const last = passes.at(-1);
            return (
              !last || (last.status === 'completed' && !last.result?.exhausted)
            );
          })
          .sort(
            (first, second) =>
              first.passes.length - second.passes.length ||
              first.rule.settings.name.localeCompare(
                second.rule.settings.name,
              ) ||
              first.rule.id.localeCompare(second.rule.id),
          );
        const next = eligible[0]?.rule;
        if (next) {
          await tx
            .insert(runs)
            .values({
              product: next.product,
              actorId: next.actorId,
              ruleId: next.id,
              window: sql`${targetWindow} || ${String(history.length + 1)}`,
              snapshot: {
                ...next.settings,
                requireEmail: true,
                id: next.id,
                revision: next.revision,
              },
            })
            .onConflictDoNothing();
        }
      }
    }
    const [job] = await tx
      .select()
      .from(runs)
      .where(eq(runs.status, 'queued'))
      .orderBy(asc(runs.createdAt), asc(runs.id))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!job) return;
    const campaign = job.window.startsWith('email-target:');
    const previous = history
      .filter(
        (run) =>
          run.ruleId === job.ruleId &&
          run.snapshot.revision === job.snapshot.revision &&
          run.result,
      )
      .at(-1);
    let result: typeof runs.$inferInsert.result = null;
    let error: string | null = null;
    try {
      result = await tx.transaction(async (work) => {
        if (!(await hasWriteAccess(work, job.actorId, job.product)))
          throw new Error('发起成员已失去产品写权限');
        if (campaign || job.window.startsWith('daily:')) {
          const [rule] = await work
            .select()
            .from(rules)
            .where(
              and(eq(rules.id, job.ruleId), eq(rules.product, job.product)),
            )
            .for('share');
          if (
            !rule?.settings.enabled ||
            rule.revision !== job.snapshot.revision
          )
            throw new Error('定时规则已暂停或更新');
        }
        if (campaign && (!goal || addedToday >= goal))
          return {
            found: 0,
            matched: 0,
            added: 0,
            creatorIds: [],
            stopReason: '已达到寻人目标或任务已关闭',
          };
        const apiKey = process.env.YOUTUBE_DATA_API_KEY;
        const requireEmail = Boolean(job.snapshot.requireEmail);
        const existingRows = await work
          .select({
            normalizedLink: creators.normalizedLink,
            youtubeSource: creators.youtubeSource,
          })
          .from(creators)
          .where(eq(creators.product, job.product));
        const existingChannelIds = new Set<string>();
        if (campaign) {
          for (const run of history) {
            for (const id of run.result?.scannedChannelIds ?? [])
              existingChannelIds.add(id);
          }
        }
        for (const row of existingRows) {
          if (row.youtubeSource?.channelId) {
            existingChannelIds.add(row.youtubeSource.channelId);
          }
          const match = row.normalizedLink.match(/\/channel\/(UC[\w-]{22})$/);
          if (match?.[1]) existingChannelIds.add(match[1]);
        }

        let stopReason: string | undefined;
        const scannedChannelIds: string[] = [];
        const collected = await collectYouTubeCreatorsUntilTarget({
          targetCount: campaign
            ? Math.min(goal - addedToday, job.snapshot.limit)
            : job.snapshot.limit,
          minSubscribers: job.snapshot.minSubscribers,
          requireEmail,
          existingChannelIds,
          maxPages: campaign ? 1 : 10,
          cursor: campaign ? previous?.result?.cursor : undefined,
          fetchPage: async ({ pageToken, order, skipChannelIds }) => {
            if (campaign && !(await reserveQuota(db, 1, 2))) {
              stopReason = '已达到自动寻找额度上限';
              return { items: [], rawChannelCount: 0 };
            }
            try {
              const page = await searchYouTubePage(
                apiKey,
                job.snapshot.keyword,
                {
                  pageToken,
                  order,
                  skipChannelIds,
                },
              );
              if (campaign)
                scannedChannelIds.push(
                  ...page.items.map(({ source }) => source.channelId),
                );
              return page;
            } catch (failure) {
              if (
                !campaign ||
                !(failure instanceof Error) ||
                !failure.message.includes('请求受限')
              )
                throw failure;
              stopReason = 'YouTube 项目配额受限';
              return { items: [], rawChannelCount: 0 };
            }
          },
          deepLookupContacts: async (channelId, videoId) => {
            if (campaign && (stopReason || !(await reserveQuota(db, 0, 3)))) {
              stopReason ??= '已达到自动寻找额度上限';
              return [];
            }
            try {
              return await discoverYouTubeContacts(apiKey, channelId, {
                videoId,
                scanExternalLinks: true,
              });
            } catch (failure) {
              if (
                campaign &&
                failure instanceof Error &&
                failure.message.includes('请求受限')
              )
                stopReason = 'YouTube 项目配额受限';
              throw failure;
            }
          },
        });

        const creatorIds: string[] = [];
        let added = 0;
        for (const {
          name,
          source,
          country,
          creatorType,
          contact: best,
        } of collected.creators.sort((first, second) =>
          first.source.channelId.localeCompare(second.source.channelId),
        )) {
          const contact: CreatorEngagement['contact'] = best
            ? {
                email: best.email,
                source: best.source,
                kind: '未知',
              }
            : null;
          const resolvedCountry = country ?? source.country ?? null;
          const resolvedType =
            creatorType ??
            inferCreatorType({
              name,
              videoTitle: source.videoTitle,
              keyword: source.keyword,
            });
          const link = 'https://www.youtube.com/channel/' + source.channelId;
          const [created] = await work
            .insert(creators)
            .values({
              product: job.product,
              actorId: job.actorId,
              link,
              normalizedLink: link,
              name,
              email: contact?.email ?? '',
              country: resolvedCountry,
              creatorType: resolvedType,
              youtubeSource: source,
              engagement: contact
                ? { revision: 1, contact, draft: null, cooperation: null }
                : null,
            })
            .onConflictDoNothing({
              target: [creators.product, creators.normalizedLink],
            })
            .returning({ id: creators.id });
          if (created) {
            creatorIds.push(created.id);
            added++;
            continue;
          }
          const target = and(
            eq(creators.product, job.product),
            eq(creators.normalizedLink, link),
            isNull(creators.deletedAt),
          );
          if (contact) {
            await work
              .update(creators)
              .set({
                email: contact.email,
                engagement: sql`coalesce(${creators.engagement}, '{"draft":null,"cooperation":null}'::jsonb)
                  || jsonb_build_object('contact', ${JSON.stringify(contact)}::jsonb,
                    'revision', coalesce((${creators.engagement}->>'revision')::integer, 0) + 1)`,
              })
              .where(
                and(
                  target,
                  eq(creators.email, ''),
                  sql`${creators.engagement}->'contact'->>'email' is null`,
                ),
              );
          }
          const [existing] = await work
            .select({ id: creators.id })
            .from(creators)
            .where(target);
          if (existing) creatorIds.push(existing.id);
        }
        return {
          found: collected.found,
          matched: collected.creators.length,
          added,
          pagesSearched: collected.pagesSearched,
          creatorIds,
          ...(campaign
            ? {
                cursor: collected.cursor,
                scannedChannelIds,
                exhausted: collected.exhausted || Boolean(stopReason),
                stopReason:
                  stopReason ??
                  (addedToday + added >= goal
                    ? '已达到寻人目标'
                    : collected.exhausted
                      ? '此规则暂无更多搜索结果'
                      : undefined),
              }
            : {}),
        };
      });
    } catch (failure) {
      error =
        failure instanceof Error &&
        (failure.message.startsWith('YouTube') ||
          failure.message.startsWith('尚未配置 YouTube') ||
          failure.message.startsWith('发起成员') ||
          failure.message.startsWith('定时规则'))
          ? failure.message
          : '寻找任务执行失败，请查看 Worker 日志';
      if (error === '寻找任务执行失败，请查看 Worker 日志')
        console.error(
          'Creator discovery failed:',
          failure instanceof Error ? failure.name : 'UnknownError',
        );
    }
    await tx
      .update(runs)
      .set({
        status: error ? 'failed' : 'completed',
        result,
        error,
        finishedAt: new Date(),
      })
      .where(eq(runs.id, job.id));
  });
}
