import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  BadGatewayException,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { outreach } from '@guangmo/database';
import { proposeYouTubeRule } from '@guangmo/agent/youtube';
import { env } from '../../config/env.js';
import {
  youtubeEmailTarget,
  type DiscoveryRuleInput,
} from '@guangmo/contracts';
import { DatabaseService } from '../../platform/database.module.js';

const { discoveryRules: rules, discoveryRuns: runs } = outreach;

@Injectable()
export class DiscoveryService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  async propose(brief: string) {
    if (!env.OPENAI_API_KEY || !env.RESEARCH_MODEL)
      throw new ServiceUnavailableException(
        '尚未配置寻找规则解析模型，可直接填写规则',
      );
    try {
      return await proposeYouTubeRule(brief, {
        apiKey: env.OPENAI_API_KEY,
        model: env.RESEARCH_MODEL,
        baseURL: env.OPENAI_BASE_URL || undefined,
      });
    } catch {
      throw new BadGatewayException('规则解析失败，请重试或手动填写');
    }
  }

  async list(product: string) {
    const db = this.database.db;
    const goal =
      product === 'MagicTattoo'
        ? youtubeEmailTarget(process.env.YOUTUBE_DISCOVERY_EMAIL_TARGET)
        : 0;
    const [records, history, progress] = await Promise.all([
      db
        .select()
        .from(rules)
        .where(eq(rules.product, product))
        .orderBy(desc(rules.updatedAt)),
      db
        .select()
        .from(runs)
        .where(eq(runs.product, product))
        .orderBy(desc(runs.createdAt), desc(runs.id))
        .limit(50),
      goal
        ? db.execute<{ added: number; searches: number; units: number }>(sql`
        select coalesce((select sum((result->>'added')::int) from ${runs}
          where product = ${product} and "window" like
            'email-target:' || to_char(now() at time zone 'Asia/Shanghai','YYYY-MM-DD') || ':%'), 0)::int as added,
          coalesce(b.searches,0) as searches, coalesce(b.units,0) as units
        from (select to_char(now() at time zone 'America/Los_Angeles','YYYY-MM-DD') as day) q
        left join ${outreach.discoveryBudget} b on b.quota_day = q.day
      `)
        : undefined,
    ]);
    return {
      rules: records.map(({ id, settings, revision }) => ({
        ...settings,
        id,
        revision,
      })),
      runs: history,
      youtubeConfigured: Boolean(process.env.YOUTUBE_DATA_API_KEY?.trim()),
      campaign: progress ? { goal, ...progress.rows[0] } : undefined,
    };
  }

  async create(product: string, actorId: string, settings: DiscoveryRuleInput) {
    const [rule] = await this.database.db
      .insert(rules)
      .values({ product, actorId, settings })
      .returning({ id: rules.id });
    return rule;
  }

  async update(
    product: string,
    id: string,
    actorId: string,
    settings: DiscoveryRuleInput,
    revision: number,
  ) {
    const db = this.database.db;
    const target = and(eq(rules.product, product), eq(rules.id, id));
    const [saved] = await db
      .update(rules)
      .set({ settings, actorId, revision: revision + 1, updatedAt: new Date() })
      .where(and(target, eq(rules.revision, revision)))
      .returning({ id: rules.id });
    if (saved) return saved;
    const [existing] = await db
      .select({ id: rules.id })
      .from(rules)
      .where(target);
    if (!existing) throw new NotFoundException('寻找规则不存在');
    throw new ConflictException('寻找规则已更新，请重新载入后再保存');
  }

  async enqueue(product: string, id: string, actorId: string, key: string) {
    return this.database.db.transaction(async (tx) => {
      const [rule] = await tx
        .select()
        .from(rules)
        .where(and(eq(rules.product, product), eq(rules.id, id)))
        .for('share');
      if (!rule) throw new NotFoundException('寻找规则不存在');
      const window = 'manual:' + key;
      const [created] = await tx
        .insert(runs)
        .values({
          product,
          actorId,
          ruleId: id,
          window,
          snapshot: { ...rule.settings, id, revision: rule.revision },
        })
        .onConflictDoNothing({ target: [runs.ruleId, runs.window] })
        .returning({ id: runs.id });
      if (created) return created;
      const [existing] = await tx
        .select({ id: runs.id })
        .from(runs)
        .where(and(eq(runs.ruleId, id), eq(runs.window, window)));
      return existing;
    });
  }
}
