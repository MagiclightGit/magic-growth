import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { CreatorEngagement } from '@guangmo/contracts';
import {
  collectYouTubeCreatorsUntilTarget,
  discoverYouTubeContacts,
  searchYouTubePage,
} from '@guangmo/agent/youtube';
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
        for (const row of existingRows) {
          if (row.youtubeSource?.channelId) {
            existingChannelIds.add(row.youtubeSource.channelId);
          }
          const match = row.normalizedLink.match(/\/channel\/(UC[\w-]{22})$/);
          if (match?.[1]) existingChannelIds.add(match[1]);
        }

        const collected = await collectYouTubeCreatorsUntilTarget({
          targetCount: job.snapshot.limit,
          minSubscribers: job.snapshot.minSubscribers,
          requireEmail,
          existingChannelIds,
          maxPages: 10,
          fetchPage: ({ pageToken, order, skipChannelIds }) =>
            searchYouTubePage(apiKey, job.snapshot.keyword, {
              pageToken,
              order,
              skipChannelIds,
            }),
          deepLookupContacts: (channelId, videoId) =>
            discoverYouTubeContacts(apiKey, channelId, {
              videoId,
              scanExternalLinks: true,
            }),
        });

        const creatorIds: string[] = [];
        let added = 0;
        for (const { name, source, contact: best } of collected.creators.sort(
          (first, second) =>
            first.source.channelId.localeCompare(second.source.channelId),
        )) {
          const contact: CreatorEngagement['contact'] = best
            ? {
                email: best.email,
                source: best.source,
                kind: '未知',
              }
            : null;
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
