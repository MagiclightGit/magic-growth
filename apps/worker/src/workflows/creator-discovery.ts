import { and, asc, eq, sql } from 'drizzle-orm';
import { searchYouTube } from '@guangmo/agent/youtube';
import { outreach, type Database } from '@guangmo/database';
import { hasWriteAccess } from './outreach.js';

const { creators, discoveryRules: rules, discoveryRuns: runs } = outreach;

export async function reconcileCreatorDiscovery(db: Database) {
  const localTime = sql`now() at time zone (${rules.settings}->>'timezone')`;
  const dailyWindow = sql`'daily:' || to_char(${localTime}, 'YYYY-MM-DD')`;
  await db.execute(sql`
    insert into ${runs} (product, rule_id, actor_id, "window", snapshot)
    select ${rules.product}, ${rules.id}, ${rules.actorId}, ${dailyWindow},
      ${rules.settings} || jsonb_build_object('id', ${rules.id}, 'revision', ${rules.revision})
    from ${rules}
    where (${rules.settings}->>'enabled')::boolean
      and (${localTime})::time >= make_time(
        (${rules.settings}->>'hour')::integer, (${rules.settings}->>'minute')::integer, 0)
      and not exists (select 1 from ${runs}
        where ${runs.ruleId} = ${rules.id} and ${runs.window} = ${dailyWindow})
    order by ${rules.id}
    limit 100
    on conflict (rule_id, "window") do nothing
  `);
  await db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(runs)
      .where(eq(runs.status, 'queued'))
      .orderBy(asc(runs.createdAt), asc(runs.id))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!job) return;
    let result: typeof runs.$inferInsert.result = null;
    let error: string | null = null;
    try {
      result = await tx.transaction(async (work) => {
        if (!(await hasWriteAccess(work, job.actorId, job.product)))
          throw new Error('发起成员已失去产品写权限');
        if (job.window.startsWith('daily:')) {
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
        const found = await searchYouTube(
          process.env.YOUTUBE_DATA_API_KEY,
          job.snapshot.keyword,
        );
        const selected = found
          .filter(
            ({ source }) =>
              job.snapshot.minSubscribers === 0 ||
              (source.subscribers !== null &&
                Number(source.subscribers) >= job.snapshot.minSubscribers),
          )
          .slice(0, job.snapshot.limit);
        const creatorIds: string[] = [];
        let added = 0;
        for (const { name, source } of selected.sort((first, second) =>
          first.source.channelId.localeCompare(second.source.channelId),
        )) {
          const link = 'https://www.youtube.com/channel/' + source.channelId;
          const [created] = await work
            .insert(creators)
            .values({
              product: job.product,
              actorId: job.actorId,
              link,
              normalizedLink: link,
              name,
              email: '',
              youtubeSource: source,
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
          const [existing] = await work
            .select({ id: creators.id })
            .from(creators)
            .where(
              and(
                eq(creators.product, job.product),
                eq(creators.normalizedLink, link),
              ),
            );
          if (existing) creatorIds.push(existing.id);
        }
        return {
          found: found.length,
          matched: selected.length,
          added,
          creatorIds,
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
