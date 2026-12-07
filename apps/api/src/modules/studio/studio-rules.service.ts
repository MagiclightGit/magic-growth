import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { growth, studio } from '@guangmo/database';
import {
  computeBurstScore,
  computeCompositeScore,
  defaultStudioRuleValues,
  type StudioCategory,
  type StudioEventFactUpdateInput,
  type StudioEventInput,
  type StudioObservationInput,
  type StudioObservationItem,
  type StudioRankedEvent,
  type StudioRuleDraftInput,
  type StudioRulePreview,
  type StudioRuleSaveInput,
  type StudioRuleVersion,
  type StudioRuleWeights,
} from '@guangmo/contracts';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';

function hashDraft(draft: StudioRuleDraftInput) {
  const normalized = {
    ...draft,
    categories: [...draft.categories].sort(),
  };
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function transportRule(
  row: typeof studio.studioRuleVersions.$inferSelect,
): StudioRuleVersion {
  return {
    id: row.id,
    product: row.product,
    version: row.version,
    weights: row.weights,
    categories: row.categories,
    timezone: row.timezone,
    dailyHour: row.dailyHour,
    dailyMinute: row.dailyMinute,
    dailyTopN: row.dailyTopN,
    burstEnabled: row.burstEnabled,
    burstIntervalHours: row.burstIntervalHours,
    burstMaxPerWindow: row.burstMaxPerWindow,
    burstMinDelta: row.burstMinDelta,
    burstBaselineFloor: row.burstBaselineFloor,
    autoIngestToLibrary: row.autoIngestToLibrary,
    dailyBudgetCents: row.dailyBudgetCents,
    minTemplateSamples: row.minTemplateSamples,
    effectiveAt: row.effectiveAt.toISOString(),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class StudioRulesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
  ) {}

  async currentRule(product?: string) {
    if (product) await this.access.require(product);
    const [row] = await this.database.db
      .select()
      .from(studio.studioRuleVersions)
      .where(
        and(
          this.access.condition(studio.studioRuleVersions.product),
          product ? eq(studio.studioRuleVersions.product, product) : undefined,
        ),
      )
      .orderBy(desc(studio.studioRuleVersions.version))
      .limit(1);
    if (!row) {
      return {
        current: null,
        defaults: product ? defaultStudioRuleValues(product) : null,
      };
    }
    return {
      current: transportRule(row),
      defaults: null,
    };
  }

  async listVersions(product?: string) {
    if (product) await this.access.require(product);
    const rows = await this.database.db
      .select()
      .from(studio.studioRuleVersions)
      .where(
        and(
          this.access.condition(studio.studioRuleVersions.product),
          product ? eq(studio.studioRuleVersions.product, product) : undefined,
        ),
      )
      .orderBy(desc(studio.studioRuleVersions.version))
      .limit(50);
    return rows.map(transportRule);
  }

  private async evaluateRanking(
    product: string,
    draft: Pick<
      StudioRuleDraftInput,
      'categories' | 'weights' | 'burstMinDelta' | 'burstBaselineFloor'
    >,
  ): Promise<StudioRankedEvent[]> {
    const events = await this.database.db
      .select()
      .from(studio.studioEvents)
      .where(
        and(
          eq(studio.studioEvents.product, product),
          inArray(studio.studioEvents.category, draft.categories),
        ),
      )
      .orderBy(desc(studio.studioEvents.capturedAt))
      .limit(60);

    if (!events.length) return [];
    const obsRows = await this.database.db
      .select()
      .from(studio.studioObservations)
      .where(
        inArray(
          studio.studioObservations.eventId,
          events.map((e) => e.id),
        ),
      )
      .orderBy(desc(studio.studioObservations.capturedAt));

    const obsByEvent = new Map<
      string,
      (typeof studio.studioObservations.$inferSelect)[]
    >();
    for (const row of obsRows) {
      const list = obsByEvent.get(row.eventId) ?? [];
      list.push(row);
      obsByEvent.set(row.eventId, list);
    }

    const maxByMetric: Record<keyof StudioRuleWeights, number> = {
      search: 0,
      media: 0,
      social: 0,
      spread: 0,
    };
    const latestMetrics = new Map<
      string,
      Partial<Record<keyof StudioRuleWeights, number | null>>
    >();
    for (const event of events) {
      const list = obsByEvent.get(event.id) ?? [];
      const metrics: Partial<Record<keyof StudioRuleWeights, number | null>> =
        {};
      for (const metric of ['search', 'media', 'social', 'spread'] as const) {
        const hit = list.find((o) => o.metric === metric && o.value !== null);
        if (hit && hit.value !== null) {
          metrics[metric] = hit.value;
          maxByMetric[metric] = Math.max(maxByMetric[metric], hit.value);
        } else {
          metrics[metric] = null;
        }
      }
      latestMetrics.set(event.id, metrics);
    }

    return events
      .map((event) => {
        const raw = latestMetrics.get(event.id) ?? {};
        const normalized: Partial<
          Record<keyof StudioRuleWeights, number | null>
        > = {};
        for (const metric of ['search', 'media', 'social', 'spread'] as const) {
          const v = raw[metric];
          normalized[metric] =
            v !== null && v !== undefined && maxByMetric[metric] > 0
              ? (v / maxByMetric[metric]) * 100
              : null;
        }
        const composite = computeCompositeScore(normalized, draft.weights);
        const list = obsByEvent.get(event.id) ?? [];
        const socialObs = list.filter(
          (o) => o.metric === 'social' && o.value !== null,
        );
        const cur = socialObs[0];
        const prev = socialObs[1];
        const hours =
          cur && prev
            ? Math.max(
                0.25,
                (cur.capturedAt.getTime() - prev.capturedAt.getTime()) /
                  3600000,
              )
            : 0;
        const burst = computeBurstScore({
          previousValue: prev?.value ?? null,
          currentValue: cur?.value ?? null,
          hoursElapsed: hours,
          newSourcesCount: Math.max(
            0,
            new Set(list.map((o) => o.source)).size - 1,
          ),
          minDelta: draft.burstMinDelta,
          baselineFloor: draft.burstBaselineFloor,
        });
        const validSources = event.sources.filter((s) =>
          /^https?:\/\//i.test(s.url),
        ).length;
        const eligible =
          event.verified && validSources > 0 && composite.score !== null;
        const skipReason = !event.verified
          ? '事件事实尚未核验'
          : validSources === 0
            ? '缺少有效 HTTP(S) 来源'
            : composite.score === null
              ? '缺少可计算的热度观测数据'
              : null;
        const coverageLabel =
          composite.observedMetrics >= 4
            ? '四维齐全'
            : composite.observedMetrics > 0
              ? `已接入来源榜（${composite.observedMetrics}/4 维）`
              : '暂无观测';
        return {
          eventId: event.id,
          title: event.title,
          category: event.category as StudioCategory,
          region: event.region,
          verified: event.verified,
          sourceCount: validSources,
          compositeScore: composite.score,
          burstScore: burst.eligible ? burst.score : null,
          coverageLabel,
          eligible,
          skipReason,
        };
      })
      .sort((a, b) => (b.compositeScore ?? -1) - (a.compositeScore ?? -1));
  }

  async previewRule(
    draft: StudioRuleDraftInput,
    actorId: string,
  ): Promise<StudioRulePreview> {
    await this.access.require(draft.product, true);
    const { current } = await this.currentRule(draft.product);
    const [currentRanking, draftRanking] = await Promise.all([
      current
        ? this.evaluateRanking(draft.product, {
            categories: current.categories,
            weights: current.weights,
            burstMinDelta: current.burstMinDelta,
            burstBaselineFloor: current.burstBaselineFloor,
          })
        : Promise.resolve([]),
      this.evaluateRanking(draft.product, draft),
    ]);
    const eligibleCount = draftRanking.filter((item) => item.eligible).length;
    const estimatedDailyVideos = Math.min(draft.dailyTopN, eligibleCount) * 2;
    const coverageNote =
      eligibleCount === 0
        ? '当前题材范围内暂无同时满足“已核验事实 + 有效来源 + 热度观测”的候选事件，下批将按实况跳过且不凑数。'
        : draftRanking.some((r) => r.coverageLabel.startsWith('已接入来源榜'))
          ? '部分事件仅具备部分维度观测，按已接入来源榜排序，不宣称全网热度。'
          : '全部候选具备完整四维归一化观测。';

    const inputHash = hashDraft(draft);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const previewBody = {
      currentVersion: current?.version ?? null,
      currentRanking: currentRanking.slice(0, 10),
      draftRanking: draftRanking.slice(0, 10),
      estimatedDailyVideos,
      coverageNote,
    };

    const [saved] = await this.database.db
      .insert(studio.studioRulePreviews)
      .values({
        product: draft.product,
        inputHash,
        draft,
        previewResult: previewBody,
        expiresAt,
        createdBy: actorId,
      })
      .returning();

    return {
      previewId: saved!.id,
      inputHash,
      expiresAt: expiresAt.toISOString(),
      ...previewBody,
    };
  }

  async saveRuleVersion(input: StudioRuleSaveInput, actorId: string) {
    await this.access.require(input.product, true);
    const { previewId, ...draft } = input;
    const expectedHash = hashDraft(draft);

    return this.database.db.transaction(async (tx) => {
      const [preview] = await tx
        .select()
        .from(studio.studioRulePreviews)
        .where(
          and(
            eq(studio.studioRulePreviews.id, previewId),
            eq(studio.studioRulePreviews.product, draft.product),
          ),
        );
      if (!preview) {
        throw new BadRequestException('找不到对应的规则预览，请先重新预览草案');
      }
      if (preview.expiresAt.getTime() < Date.now()) {
        throw new ConflictException('规则预览已过期，请重新预览后再确认生效');
      }
      if (preview.inputHash !== expectedHash) {
        throw new ConflictException(
          '规则草案在预览后已发生变化，请重新预览后再确认下批生效',
        );
      }

      const [latest] = await tx
        .select()
        .from(studio.studioRuleVersions)
        .where(eq(studio.studioRuleVersions.product, draft.product))
        .orderBy(desc(studio.studioRuleVersions.version))
        .limit(1);
      const nextVersion = (latest?.version ?? 0) + 1;

      const [created] = await tx
        .insert(studio.studioRuleVersions)
        .values({
          product: draft.product,
          version: nextVersion,
          weights: draft.weights,
          categories: draft.categories,
          timezone: draft.timezone,
          dailyHour: draft.dailyHour,
          dailyMinute: draft.dailyMinute,
          dailyTopN: draft.dailyTopN,
          burstEnabled: draft.burstEnabled,
          burstIntervalHours: draft.burstIntervalHours,
          burstMaxPerWindow: draft.burstMaxPerWindow,
          burstMinDelta: draft.burstMinDelta,
          burstBaselineFloor: draft.burstBaselineFloor,
          autoIngestToLibrary: draft.autoIngestToLibrary,
          dailyBudgetCents: draft.dailyBudgetCents,
          minTemplateSamples: draft.minTemplateSamples,
          effectiveAt: new Date(),
          createdBy: actorId,
        })
        .returning();

      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: created!.id,
        action: 'studio.rule.saved',
        details: {
          product: draft.product,
          beforeVersion: latest?.version ?? null,
          afterVersion: nextVersion,
          previewId,
        },
      });
      return transportRule(created!);
    });
  }

  async listEvents(product?: string) {
    if (product) await this.access.require(product);
    const events = await this.database.db
      .select()
      .from(studio.studioEvents)
      .where(
        and(
          this.access.condition(studio.studioEvents.product),
          product ? eq(studio.studioEvents.product, product) : undefined,
        ),
      )
      .orderBy(desc(studio.studioEvents.updatedAt))
      .limit(100);
    if (!events.length) return [];
    const obsRows = await this.database.db
      .select({ eventId: studio.studioObservations.eventId })
      .from(studio.studioObservations)
      .where(
        inArray(
          studio.studioObservations.eventId,
          events.map((e) => e.id),
        ),
      );
    const countMap = new Map<string, number>();
    for (const row of obsRows) {
      countMap.set(row.eventId, (countMap.get(row.eventId) ?? 0) + 1);
    }
    return events.map((e) => ({
      id: e.id,
      product: e.product,
      title: e.title,
      region: e.region,
      category: e.category as StudioCategory,
      summary: e.summary,
      factVersion: e.factVersion,
      verified: e.verified,
      sources: e.sources,
      intelligenceId: e.intelligenceId,
      observationCount: countMap.get(e.id) ?? 0,
      capturedAt: e.capturedAt.toISOString(),
      updatedAt: e.updatedAt.toISOString(),
    }));
  }

  async createEvent(input: StudioEventInput, actorId: string) {
    await this.access.require(input.product, true);
    if (
      input.verified &&
      !input.sources.some((s) => /^https?:\/\//i.test(s.url))
    ) {
      throw new BadRequestException(
        '标记为已核验的事件必须至少包含 1 条有效 HTTP(S) 来源',
      );
    }
    const [created] = await this.database.db
      .insert(studio.studioEvents)
      .values({
        product: input.product,
        title: input.title,
        region: input.region,
        category: input.category,
        summary: input.summary,
        verified: input.verified,
        sources: input.sources,
        intelligenceId: input.intelligenceId ?? null,
        createdBy: actorId,
      })
      .returning();
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: created!.id,
      action: 'studio.event.created',
      details: { product: input.product, verified: input.verified },
    });
    return {
      ...created!,
      category: created!.category as StudioCategory,
      observationCount: 0,
      capturedAt: created!.capturedAt.toISOString(),
      updatedAt: created!.updatedAt.toISOString(),
    };
  }

  async listObservations(
    product: string,
    eventId: string,
  ): Promise<StudioObservationItem[]> {
    await this.access.require(product);
    const db = this.database.db;
    const [event] = await db
      .select({ id: studio.studioEvents.id })
      .from(studio.studioEvents)
      .where(
        and(
          eq(studio.studioEvents.id, eventId),
          eq(studio.studioEvents.product, product),
        ),
      );
    if (!event) throw new NotFoundException('热点事件不存在');
    const observations = studio.studioObservations;
    const rows = await db
      .select()
      .from(observations)
      .where(eq(observations.eventId, event.id))
      .orderBy(desc(observations.capturedAt), desc(observations.id))
      .limit(200);
    return rows.map(({ id, source, metric, value, windowKey, capturedAt }) => ({
      id,
      source,
      metric,
      value,
      windowKey,
      capturedAt: capturedAt.toISOString(),
    }));
  }

  async addObservation(
    eventId: string,
    input: StudioObservationInput,
    actorId: string,
  ) {
    const [event] = await this.database.db
      .select()
      .from(studio.studioEvents)
      .where(eq(studio.studioEvents.id, eventId));
    if (!event) throw new NotFoundException('热点事件不存在');
    await this.access.require(event.product, true);
    const [obs] = await this.database.db
      .insert(studio.studioObservations)
      .values({
        eventId,
        source: input.source,
        metric: input.metric,
        value: input.value,
        windowKey: input.windowKey,
        capturedAt: input.capturedAt ? new Date(input.capturedAt) : new Date(),
      })
      .returning();
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: obs!.id,
      action: 'studio.observation.recorded',
      details: { eventId, metric: input.metric, value: input.value },
    });
    return obs!;
  }

  async updateEventFact(
    eventId: string,
    input: StudioEventFactUpdateInput,
    actorId: string,
  ) {
    return this.database.db.transaction(async (tx) => {
      const [event] = await tx
        .select()
        .from(studio.studioEvents)
        .where(eq(studio.studioEvents.id, eventId))
        .for('update');
      if (!event) throw new NotFoundException('热点事件不存在');
      await this.access.require(event.product, true);

      const nextSources = input.sources ?? event.sources;
      const nextVerified = input.verified ?? event.verified;
      if (
        nextVerified &&
        !nextSources.some((s) => /^https?:\/\//i.test(s.url))
      ) {
        throw new BadRequestException(
          '已核验事件必须保留至少 1 条有效 HTTP(S) 来源',
        );
      }

      const nextFactVersion = event.factVersion + 1;
      const [updated] = await tx
        .update(studio.studioEvents)
        .set({
          title: input.title ?? event.title,
          summary: input.summary,
          verified: nextVerified,
          sources: nextSources,
          factVersion: nextFactVersion,
          updatedAt: new Date(),
        })
        .where(eq(studio.studioEvents.id, eventId))
        .returning();

      let frozenVideos = 0;
      if (input.coreFactChanged) {
        // Freeze historical videos tied to older fact versions while preserving in-flight budget reservations.
        const frozen = await tx
          .update(studio.studioVideos)
          .set({
            factStale: true,
            productionState: 'fact_stale',
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(studio.studioVideos.eventId, eventId),
              eq(studio.studioVideos.factVersion, event.factVersion),
            ),
          )
          .returning({ id: studio.studioVideos.id });
        frozenVideos = frozen.length;
      }

      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: eventId,
        action: 'studio.event.fact_updated',
        details: {
          beforeFactVersion: event.factVersion,
          afterFactVersion: nextFactVersion,
          coreFactChanged: input.coreFactChanged,
          frozenVideos,
          reason: input.reason,
        },
      });
      return {
        ...updated!,
        frozenVideos,
        capturedAt: updated!.capturedAt.toISOString(),
        updatedAt: updated!.updatedAt.toISOString(),
      };
    });
  }
}
