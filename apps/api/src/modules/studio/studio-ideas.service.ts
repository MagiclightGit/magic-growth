import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { growth, studio } from '@guangmo/database';
import type {
  StudioCategory,
  StudioIdea,
  StudioIdeaInput,
  StudioIdeaProduceInput,
  StudioIdeaSourceType,
  StudioIdeaUpdateInput,
} from '@guangmo/contracts';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';
import { StudioTemplatesService } from './studio-templates.service.js';

function transportIdea(
  row: typeof studio.studioIdeas.$inferSelect,
): StudioIdea {
  return {
    id: row.id,
    product: row.product,
    title: row.title,
    sourceType: row.sourceType as StudioIdeaSourceType,
    platform: row.platform,
    referenceUrl: row.referenceUrl,
    notes: row.notes,
    hook: row.hook,
    structure: row.structure,
    views: row.views,
    growthRate: row.growthRate,
    capturedAt: row.capturedAt ? row.capturedAt.toISOString() : null,
    saved: row.saved,
    promotedTemplateId: row.promotedTemplateId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class StudioIdeasService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
    @Inject(StudioTemplatesService)
    private readonly templates: StudioTemplatesService,
  ) {}

  async list(product?: string, savedOnly = false) {
    if (product) await this.access.require(product);
    const rows = await this.database.db
      .select()
      .from(studio.studioIdeas)
      .where(
        and(
          this.access.condition(studio.studioIdeas.product),
          product ? eq(studio.studioIdeas.product, product) : undefined,
          savedOnly ? eq(studio.studioIdeas.saved, true) : undefined,
        ),
      )
      .orderBy(desc(studio.studioIdeas.updatedAt))
      .limit(100);
    return rows.map(transportIdea);
  }

  async create(input: StudioIdeaInput, actorId: string) {
    await this.access.require(input.product, true);
    if (!input.referenceUrl && !input.notes.trim()) {
      throw new BadRequestException('请至少填写参考链接或想法说明');
    }
    const [row] = await this.database.db
      .insert(studio.studioIdeas)
      .values({
        product: input.product,
        title: input.title,
        sourceType: input.sourceType,
        platform: input.platform,
        referenceUrl: input.referenceUrl ?? null,
        notes: input.notes,
        hook: input.hook,
        structure: input.structure,
        views: input.views ?? null,
        growthRate: input.growthRate ?? null,
        capturedAt: input.capturedAt ? new Date(input.capturedAt) : null,
        saved: input.saved,
        createdBy: actorId,
      })
      .returning();
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: row!.id,
      action: 'studio.idea.created',
      details: { product: input.product, sourceType: input.sourceType },
    });
    return transportIdea(row!);
  }

  async update(id: string, input: StudioIdeaUpdateInput, actorId: string) {
    const [existing] = await this.database.db
      .select()
      .from(studio.studioIdeas)
      .where(eq(studio.studioIdeas.id, id));
    if (!existing) throw new NotFoundException('灵感不存在');
    await this.access.require(existing.product, true);
    const [updated] = await this.database.db
      .update(studio.studioIdeas)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.hook !== undefined ? { hook: input.hook } : {}),
        ...(input.structure !== undefined
          ? { structure: input.structure }
          : {}),
        ...(input.saved !== undefined ? { saved: input.saved } : {}),
        updatedAt: new Date(),
      })
      .where(eq(studio.studioIdeas.id, id))
      .returning();
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: id,
      action: 'studio.idea.updated',
      details: input,
    });
    return transportIdea(updated!);
  }

  async produce(id: string, input: StudioIdeaProduceInput, actorId: string) {
    const [idea] = await this.database.db
      .select()
      .from(studio.studioIdeas)
      .where(eq(studio.studioIdeas.id, id));
    if (!idea) throw new NotFoundException('灵感不存在');
    await this.access.require(idea.product, true);

    const event = input.eventId
      ? (
          await this.database.db
            .select()
            .from(studio.studioEvents)
            .where(
              and(
                eq(studio.studioEvents.id, input.eventId),
                eq(studio.studioEvents.product, idea.product),
              ),
            )
        )[0]
      : null;

    let templateVersionId: string | null = null;
    if (input.templateId) {
      const [tpl] = await this.database.db
        .select()
        .from(studio.studioTemplates)
        .where(
          and(
            eq(studio.studioTemplates.id, input.templateId),
            eq(studio.studioTemplates.product, idea.product),
          ),
        );
      if (tpl?.currentVersionId) templateVersionId = tpl.currentVersionId;
    }

    const [latestRule] = await this.database.db
      .select({ id: studio.studioRuleVersions.id })
      .from(studio.studioRuleVersions)
      .where(eq(studio.studioRuleVersions.product, idea.product))
      .orderBy(desc(studio.studioRuleVersions.version))
      .limit(1);

    const windowKey = `idea-${new Date().toISOString().slice(0, 16)}`;
    const idempotencyKey = `idea:${idea.id}:${event?.id ?? 'unlinked'}:${input.angle}:${Date.now()}`;

    // Always starts at pending_verification: external video reference is NEVER treated as verified news fact.
    const [job] = await this.database.db
      .insert(studio.studioProductionJobs)
      .values({
        product: idea.product,
        idempotencyKey,
        origin: 'idea',
        windowKey,
        eventId: event?.id ?? null,
        ideaId: idea.id,
        factVersion: event?.factVersion ?? 1,
        factSnapshot: event
          ? {
              title: event.title,
              summary: event.summary,
              sources: event.sources,
            }
          : null,
        ruleVersionId: latestRule?.id ?? null,
        templateVersionId,
        angle: input.angle,
        selectionReason: `由灵感「${idea.title}」发起生产意图${input.notes ? `：${input.notes}` : ''}（须完成事实核验后才能出片）`,
        productionState: 'pending_verification',
        createdBy: actorId,
      })
      .returning();

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: job!.id,
      action: 'studio.idea.produce_requested',
      details: {
        ideaId: idea.id,
        eventId: event?.id ?? null,
        angle: input.angle,
      },
    });
    return job!;
  }

  async promoteToTemplate(id: string, actorId: string) {
    const [idea] = await this.database.db
      .select()
      .from(studio.studioIdeas)
      .where(eq(studio.studioIdeas.id, id));
    if (!idea) throw new NotFoundException('灵感不存在');
    await this.access.require(idea.product, true);

    const created = await this.templates.create(
      {
        product: idea.product,
        name: `${idea.title.slice(0, 80)}（模板候选）`,
        hook:
          idea.hook.trim() || `参考灵感「${idea.title}」的开场钩子（待补充）`,
        sequence:
          idea.structure.trim() ||
          idea.notes.trim() ||
          '开头钩子 → 核心事实 → 原因解释 → 行动收尾（待补充）',
        categories: ['creator_economy' as StudioCategory],
        variables: ['核心事件', '关键数据', '出处来源'],
        durationSec: 45,
        source: idea.referenceUrl
          ? `灵感沉淀：${idea.platform || '外部参考'} (${idea.referenceUrl})`
          : `灵感沉淀：${idea.title}`,
        canvasBinding: '',
        canvasVerified: false,
      },
      actorId,
    );

    await this.database.db
      .update(studio.studioIdeas)
      .set({ promotedTemplateId: created.id, updatedAt: new Date() })
      .where(eq(studio.studioIdeas.id, id));

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: id,
      action: 'studio.idea.promoted_template',
      details: { templateId: created.id },
    });
    return created;
  }
}
