import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { growth, outreach } from '@guangmo/database';
import {
  normalizeCreatorLink,
  type creatorInput,
  type creatorCsv,
  type CsvRow,
  type CreatorEngagement,
  type YouTubeSource,
} from '@guangmo/contracts';
import type { z } from 'zod';
import { DatabaseService } from '../../platform/database.module.js';
import { exportCreatorCsv, readCreatorCsv } from './creator-csv.js';

const { batches, creators } = outreach;
const creatorFields = {
  id: creators.id,
  link: creators.link,
  name: creators.name,
  email: creators.email,
  batchId: creators.batchId,
  createdAt: creators.createdAt,
  youtubeSource: creators.youtubeSource,
};

@Injectable()
export class CreatorsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  list(
    product: string,
    filters: { before?: string; q?: string; contact?: 'available' | 'missing' },
  ) {
    const { before, q, contact } = filters;
    const db = this.database.db;
    const hasContact = sql`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), nullif(${creators.email}, '')) is not null`;
    return db
      .select({ ...creatorFields, hasContact: sql<boolean>`${hasContact}` })
      .from(creators)
      .where(
        and(
          eq(creators.product, product),
          q
            ? sql`strpos(lower(concat_ws(' ', ${creators.name}, ${creators.link}, ${creators.youtubeSource}->>'keyword')), lower(${q})) > 0`
            : undefined,
          contact
            ? contact === 'available'
              ? hasContact
              : sql`not (${hasContact})`
            : undefined,
          before
            ? sql`(${creators.createdAt}, ${creators.id}) < (
          select cursor.created_at, cursor.id from outreach_creators cursor
          where cursor.product = ${product} and cursor.id = ${before}
        )`
            : undefined,
        ),
      )
      .orderBy(desc(creators.createdAt), desc(creators.id))
      .limit(50);
  }

  async export(product: string, actorId: string) {
    const db = this.database.db;
    const rows = await db
      .select({
        link: creators.link,
        name: creators.name,
        email: creators.email,
        engagement: creators.engagement,
        youtubeSource: creators.youtubeSource,
      })
      .from(creators)
      .where(eq(creators.product, product))
      .orderBy(desc(creators.createdAt), desc(creators.id))
      .limit(5001);
    if (rows.length > 5000)
      throw new BadRequestException('单次导出最多支持 5000 条创作者记录');
    await db.insert(growth.auditLog).values({
      actorId,
      objectId: product,
      action: 'outreach.creators.export',
      details: { count: rows.length },
    });
    return exportCreatorCsv([
      [
        'link',
        'name',
        'email',
        'contact_source',
        'youtube_keyword',
        'collected_at',
      ],
      ...rows.map((row) => [
        row.link,
        row.name,
        row.engagement?.contact?.email ?? row.email,
        row.engagement?.contact?.source ?? '',
        row.youtubeSource?.keyword ?? '',
        row.youtubeSource?.collectedAt ?? '',
      ]),
    ]);
  }

  async youtubeChannel(product: string, id: string) {
    const [creator] = await this.database.db
      .select({ source: creators.youtubeSource })
      .from(creators)
      .where(and(eq(creators.id, id), eq(creators.product, product)));
    if (!creator) throw new NotFoundException('创作者记录不存在');
    if (!creator.source)
      throw new BadRequestException('此档案没有可查询的 YouTube 频道来源');
    return creator.source.channelId;
  }

  batch(product: string, id: string) {
    return this.database.db
      .select()
      .from(batches)
      .where(and(eq(batches.product, product), eq(batches.id, id)));
  }

  async saveEngagement(product: string, id: string, input: CreatorEngagement) {
    const match = and(eq(creators.product, product), eq(creators.id, id));
    const db = this.database.db;
    const [saved] = await db
      .update(creators)
      .set({
        engagement: { ...input, revision: input.revision + 1 },
        contactVerification: sql`case when ${creators.contactVerification}->>'email' = ${input.contact?.email ?? null}
          then ${creators.contactVerification} else null end`,
      })
      .where(
        and(
          match,
          sql`coalesce((${creators.engagement}->>'revision')::integer, 0) = ${input.revision}`,
        ),
      )
      .returning({ engagement: creators.engagement });
    if (saved) return saved.engagement;
    const [creator] = await db
      .select({ id: creators.id })
      .from(creators)
      .where(match);
    if (!creator) throw new NotFoundException('创作者记录不存在');
    throw new ConflictException('建联资料已更新，请重新载入后再保存');
  }

  async verifyContact(product: string, id: string, actorId: string) {
    const db = this.database.db;
    return db.transaction(async (tx) => {
      const target = and(eq(creators.id, id), eq(creators.product, product));
      const [creator] = await tx
        .select({
          engagement: creators.engagement,
          current: creators.contactVerification,
        })
        .from(creators)
        .where(target)
        .for('update');
      if (!creator) throw new NotFoundException('创作者记录不存在');
      const email = creator.engagement?.contact?.email;
      if (!email) throw new BadRequestException('请先保存商务邮箱及来源');
      if (creator.current?.status === 'pending') return creator.current;
      const now = new Date();
      const [updated] = await tx
        .update(creators)
        .set({
          contactVerification: {
            email,
            actorId,
            status: 'pending',
            attempts: 0,
            nextCheckAt: now.toISOString(),
            checkedAt: null,
          },
        })
        .where(target)
        .returning({ verification: creators.contactVerification });
      return updated?.verification;
    });
  }

  create(
    product: string,
    actorId: string,
    input: z.infer<typeof creatorInput>,
    youtubeSource?: YouTubeSource,
  ) {
    const normalizedLink = normalizeCreatorLink(input.link)!;
    return this.database.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(creators)
        .values({ ...input, normalizedLink, product, actorId, youtubeSource })
        .onConflictDoNothing({
          target: [creators.product, creators.normalizedLink],
        })
        .returning(creatorFields);
      if (created) return { duplicate: false, creator: created };
      const [creator] = await tx
        .select(creatorFields)
        .from(creators)
        .where(
          and(
            eq(creators.product, product),
            eq(creators.normalizedLink, normalizedLink),
          ),
        );
      return { duplicate: true, creator };
    });
  }

  async import(
    product: string,
    actorId: string,
    file: z.infer<typeof creatorCsv>,
    preview: boolean,
  ) {
    let parsed: ReturnType<typeof readCreatorCsv>;
    try {
      if (Buffer.byteLength(file.csv) > 48000)
        throw new Error('CSV 最大支持 48 KB');
      parsed = readCreatorCsv(file.csv);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : '无法读取 CSV',
      );
    }

    return this.database.db.transaction(async (tx) => {
      const links = [
        ...new Map(
          parsed
            .flatMap(({ input }) =>
              input ? [[input.normalizedLink, input] as const] : [],
            )
            .reverse(),
        ).values(),
      ].sort((a, b) => a.normalizedLink.localeCompare(b.normalizedLink, 'en'));
      const [batch] = preview
        ? []
        : await tx
            .insert(batches)
            .values({ product, actorId, filename: file.filename, rows: [] })
            .returning();
      const created =
        batch && links.length
          ? await tx
              .insert(creators)
              .values(
                links.map((input) => ({
                  ...input,
                  product,
                  actorId,
                  batchId: batch.id,
                })),
              )
              .onConflictDoNothing({
                target: [creators.product, creators.normalizedLink],
              })
              .returning({ key: creators.normalizedLink, id: creators.id })
          : [];
      const createdKeys = new Set(created.map((row) => row.key));
      const existing = links.length
        ? await tx
            .select({ key: creators.normalizedLink, id: creators.id })
            .from(creators)
            .where(
              and(
                eq(creators.product, product),
                inArray(
                  creators.normalizedLink,
                  links.map((link) => link.normalizedLink),
                ),
              ),
            )
        : [];
      const byKey = new Map(existing.map((row) => [row.key, row.id]));
      const seen = new Set<string>();
      const rows = parsed.map(({ result, input }): CsvRow => {
        if (!input) return result;
        const key = input.normalizedLink;
        const creatorId = byKey.get(key);
        if (seen.has(key))
          return {
            ...result,
            creatorId,
            status: 'duplicate',
            reason: 'CSV 内链接重复',
          };
        seen.add(key);
        if (createdKeys.has(key))
          return { ...result, creatorId, status: 'created' };
        if (creatorId)
          return {
            ...result,
            creatorId,
            status: 'duplicate',
            reason: '产品内已有该链接',
          };
        return result;
      });
      if (batch)
        await tx.update(batches).set({ rows }).where(eq(batches.id, batch.id));
      return { id: batch?.id ?? null, filename: file.filename, rows };
    });
  }
}
