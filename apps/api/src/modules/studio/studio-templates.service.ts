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
  computeFollowsPerThousand,
  computeMedian,
  validateTemplateTransition,
  type StudioCategory,
  type StudioTemplate,
  type StudioTemplateInput,
  type StudioTemplatePerformance,
  type StudioTemplateStatus,
  type StudioTemplateStatusInput,
  type StudioTemplateVersion,
  type StudioTemplateVersionInput,
} from '@guangmo/contracts';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';

function transportVersion(
  row: typeof studio.studioTemplateVersions.$inferSelect,
): StudioTemplateVersion {
  return {
    id: row.id,
    templateId: row.templateId,
    version: row.version,
    hook: row.hook,
    sequence: row.sequence,
    categories: row.categories as StudioCategory[],
    variables: row.variables,
    durationSec: row.durationSec,
    source: row.source,
    canvasBinding: row.canvasBinding,
    canvasVerified: row.canvasVerified,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class StudioTemplatesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
  ) {}

  private async minSamplesForProduct(product: string) {
    const [rule] = await this.database.db
      .select({
        minTemplateSamples: studio.studioRuleVersions.minTemplateSamples,
      })
      .from(studio.studioRuleVersions)
      .where(eq(studio.studioRuleVersions.product, product))
      .orderBy(desc(studio.studioRuleVersions.version))
      .limit(1);
    return rule?.minTemplateSamples ?? 5;
  }

  async list(product?: string): Promise<StudioTemplate[]> {
    if (product) await this.access.require(product);
    const templates = await this.database.db
      .select()
      .from(studio.studioTemplates)
      .where(
        and(
          this.access.condition(studio.studioTemplates.product),
          product ? eq(studio.studioTemplates.product, product) : undefined,
        ),
      )
      .orderBy(desc(studio.studioTemplates.updatedAt))
      .limit(100);
    if (!templates.length) return [];

    const templateIds = templates.map((t) => t.id);
    const versions = await this.database.db
      .select()
      .from(studio.studioTemplateVersions)
      .where(inArray(studio.studioTemplateVersions.templateId, templateIds))
      .orderBy(desc(studio.studioTemplateVersions.version));

    const versionIds = versions.map((v) => v.id);
    const publications = versionIds.length
      ? await this.database.db
          .select()
          .from(studio.studioPublications)
          .where(
            inArray(studio.studioPublications.templateVersionId, versionIds),
          )
      : [];

    const ruleMinSamplesByProduct = new Map<string, number>();
    for (const p of new Set(templates.map((t) => t.product))) {
      ruleMinSamplesByProduct.set(p, await this.minSamplesForProduct(p));
    }

    return templates.map((tpl) => {
      const tplVersions = versions
        .filter((v) => v.templateId === tpl.id)
        .map(transportVersion);
      const currentVersion =
        tplVersions.find((v) => v.id === tpl.currentVersionId) ??
        tplVersions[0]!;
      const minSamples = ruleMinSamplesByProduct.get(tpl.product) ?? 5;

      // Performance strictly bound to exact templateVersionId + platform + account + windowHours
      const versionNumberById = new Map(
        tplVersions.map((v) => [v.id, v.version]),
      );
      const groups = new Map<
        string,
        {
          versionId: string;
          version: number;
          platform: string;
          account: string;
          windowHours: number;
          views: number[];
          follows: number[];
          viewsForFollows: number[];
        }
      >();

      const currentVersionPubs = publications.filter(
        (p) => p.templateVersionId === currentVersion.id,
      );
      for (const pub of publications) {
        if (!pub.templateVersionId) continue;
        const verNum = versionNumberById.get(pub.templateVersionId);
        if (verNum === undefined) continue;
        const key = `${pub.templateVersionId}:${pub.platform}:${pub.account}:${pub.windowHours}`;
        const bucket = groups.get(key) ?? {
          versionId: pub.templateVersionId,
          version: verNum,
          platform: pub.platform,
          account: pub.account,
          windowHours: pub.windowHours,
          views: [],
          follows: [],
          viewsForFollows: [],
        };
        bucket.views.push(pub.views);
        if (pub.follows !== null && pub.views > 0) {
          bucket.follows.push(pub.follows);
          bucket.viewsForFollows.push(pub.views);
        }
        groups.set(key, bucket);
      }

      const performance: StudioTemplatePerformance[] = [...groups.values()].map(
        (g) => {
          const totalViews = g.viewsForFollows.reduce((a, b) => a + b, 0);
          const totalFollows = g.follows.reduce((a, b) => a + b, 0);
          return {
            versionId: g.versionId,
            version: g.version,
            platform: g.platform,
            account: g.account,
            windowHours: g.windowHours,
            sampleCount: g.views.length,
            medianViews: computeMedian(g.views),
            followsPerThousand:
              g.follows.length > 0
                ? computeFollowsPerThousand(totalViews, totalFollows)
                : null,
            smallSample: g.views.length < minSamples,
          };
        },
      );

      // Current version summary (new recipe version clears its own samples!)
      const currentViews = currentVersionPubs.map((p) => p.views);
      const currentAttributed = currentVersionPubs.filter(
        (p) => p.follows !== null && p.views > 0,
      );
      const currentFollowsPerThousand = currentAttributed.length
        ? computeFollowsPerThousand(
            currentAttributed.reduce((s, p) => s + p.views, 0),
            currentAttributed.reduce((s, p) => s + (p.follows ?? 0), 0),
          )
        : null;

      return {
        id: tpl.id,
        product: tpl.product,
        name: tpl.name,
        status: tpl.status as StudioTemplateStatus,
        autoAdopt: tpl.autoAdopt,
        currentVersionId: currentVersion.id,
        currentVersion,
        versions: tplVersions,
        performance,
        totalSamples: currentViews.length,
        medianViews: computeMedian(currentViews),
        followsPerThousand: currentFollowsPerThousand,
        revision: tpl.revision,
        createdAt: tpl.createdAt.toISOString(),
        updatedAt: tpl.updatedAt.toISOString(),
      };
    });
  }

  async create(input: StudioTemplateInput, actorId: string) {
    await this.access.require(input.product, true);
    const id = await this.database.db.transaction(async (tx) => {
      const [tpl] = await tx
        .insert(studio.studioTemplates)
        .values({
          product: input.product,
          name: input.name,
          status: 'candidate',
          autoAdopt: false,
          createdBy: actorId,
        })
        .returning();
      const [ver] = await tx
        .insert(studio.studioTemplateVersions)
        .values({
          templateId: tpl!.id,
          version: 1,
          hook: input.hook,
          sequence: input.sequence,
          categories: input.categories,
          variables: input.variables,
          durationSec: input.durationSec,
          source: input.source,
          canvasBinding: input.canvasBinding,
          canvasVerified: input.canvasVerified,
          createdBy: actorId,
        })
        .returning();
      await tx
        .update(studio.studioTemplates)
        .set({ currentVersionId: ver!.id })
        .where(eq(studio.studioTemplates.id, tpl!.id));
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: tpl!.id,
        action: 'studio.template.created',
        details: { product: input.product, name: input.name, version: 1 },
      });
      return tpl!.id;
    });
    const list = await this.list(input.product);
    return list.find((item) => item.id === id)!;
  }

  async updateStatus(
    id: string,
    input: StudioTemplateStatusInput,
    actorId: string,
  ) {
    const [existing] = await this.database.db
      .select()
      .from(studio.studioTemplates)
      .where(eq(studio.studioTemplates.id, id));
    if (!existing) throw new NotFoundException('模板不存在');
    await this.access.require(existing.product, true);

    const ownSamples = existing.currentVersionId
      ? (
          await this.database.db
            .select({ id: studio.studioPublications.id })
            .from(studio.studioPublications)
            .where(
              eq(
                studio.studioPublications.templateVersionId,
                existing.currentVersionId,
              ),
            )
        ).length
      : 0;
    const minSamples = await this.minSamplesForProduct(existing.product);

    const check = validateTemplateTransition({
      status: input.status,
      autoAdopt: input.autoAdopt,
      ownSamples,
      minSamples,
    });
    if (!check.ok) throw new BadRequestException(check.message);

    // Status-only maintenance change does NOT bump template version.
    const [updated] = await this.database.db
      .update(studio.studioTemplates)
      .set({
        status: input.status,
        autoAdopt: input.autoAdopt,
        revision: input.revision + 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(studio.studioTemplates.id, id),
          eq(studio.studioTemplates.revision, input.revision),
        ),
      )
      .returning();
    if (!updated) throw new ConflictException('模板状态已被更新，请刷新后重试');

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: id,
      action: 'studio.template.status_updated',
      details: {
        before: { status: existing.status, autoAdopt: existing.autoAdopt },
        after: { status: input.status, autoAdopt: input.autoAdopt },
      },
    });
    const list = await this.list(existing.product);
    return list.find((item) => item.id === id)!;
  }

  async createVersion(
    id: string,
    input: StudioTemplateVersionInput,
    actorId: string,
  ) {
    const [existing] = await this.database.db
      .select()
      .from(studio.studioTemplates)
      .where(eq(studio.studioTemplates.id, id));
    if (!existing) throw new NotFoundException('模板不存在');
    await this.access.require(existing.product, true);

    await this.database.db.transaction(async (tx) => {
      const [latest] = await tx
        .select()
        .from(studio.studioTemplateVersions)
        .where(eq(studio.studioTemplateVersions.templateId, id))
        .orderBy(desc(studio.studioTemplateVersions.version))
        .limit(1);
      const nextVersion = (latest?.version ?? 0) + 1;
      const [ver] = await tx
        .insert(studio.studioTemplateVersions)
        .values({
          templateId: id,
          version: nextVersion,
          hook: input.hook,
          sequence: input.sequence,
          categories: input.categories,
          variables: input.variables,
          durationSec: input.durationSec,
          source: input.source,
          canvasBinding: input.canvasBinding,
          canvasVerified: input.canvasVerified,
          createdBy: actorId,
        })
        .returning();

      // Recipe edit resets template back to testing and disables autoAdopt.
      await tx
        .update(studio.studioTemplates)
        .set({
          currentVersionId: ver!.id,
          status: 'testing',
          autoAdopt: false,
          revision: existing.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(studio.studioTemplates.id, id));

      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: id,
        action: 'studio.template.version_created',
        details: {
          beforeVersion: latest?.version ?? null,
          afterVersion: nextVersion,
        },
      });
    });

    const list = await this.list(existing.product);
    return list.find((item) => item.id === id)!;
  }
}
