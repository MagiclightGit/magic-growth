import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { growth, outreach } from '@guangmo/database';
import {
  discoverYouTubeContacts,
  fetchYouTubeChannelProfiles,
  pickBestPublicContact,
} from '@guangmo/agent/youtube';
import {
  inferCreatorType,
  normalizeCountryCode,
  normalizeCreatorLink,
  type creatorInput,
  type creatorCsv,
  type Creator,
  type CreatorBulkProfileUpdateInput,
  type CreatorEnrichEmailsResult,
  type CreatorEnrichProfilesResult,
  type CreatorOutreachState,
  type CreatorOutreachStatus,
  type CreatorPoolSummary,
  type CreatorProfileUpdateInput,
  type CreatorReadyIdsResult,
  type CsvRow,
  type CreatorEngagement,
  type YouTubeSource,
  youtubeEmailTarget,
} from '@guangmo/contracts';
import type { z } from 'zod';
import { DatabaseService } from '../../platform/database.module.js';
import { exportCreatorCsv, readCreatorCsv } from './creator-csv.js';

const { batches, creators, messages } = outreach;
const formalFirstMail = and(
  eq(messages.product, creators.product),
  eq(messages.creatorId, creators.id),
  eq(messages.creatorOutreach, true),
  isNull(messages.parentId),
);
const initialEngagement = (
  email: string,
  source: string,
): CreatorEngagement | null =>
  email
    ? {
        revision: 1,
        contact: { email, source, kind: '未知' },
        draft: null,
        cooperation: null,
      }
    : null;
const creatorFields = {
  id: creators.id,
  link: creators.link,
  name: creators.name,
  email: creators.email,
  creatorType: creators.creatorType,
  country: creators.country,
  batchId: creators.batchId,
  createdAt: creators.createdAt,
  youtubeSource: creators.youtubeSource,
  deletedAt: creators.deletedAt,
};

@Injectable()
export class CreatorsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  async summary(product: string): Promise<CreatorPoolSummary> {
    const db = this.database.db;
    const dailyEmailGoal =
      product === 'MagicTattoo'
        ? youtubeEmailTarget(process.env.YOUTUBE_DISCOVERY_EMAIL_TARGET)
        : 0;
    const since = sql`date_trunc('day', now(), 'Asia/Shanghai')`;
    const hasContactExpr = sql`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), nullif(${creators.email}, '')) is not null`;
    const contactedExpr = sql`exists (
      select 1 from ${outreach.messages} m
      where m.product = ${creators.product}
        and m.creator_id = ${creators.id}
        and m.creator_outreach = true
        and m.parent_id is null
        and m.status in ('queued', 'sending', 'sent', 'uncertain')
    )`;
    const [{ rows }, countryRows, typeRows] = await Promise.all([
      db.execute<
        Omit<
          CreatorPoolSummary,
          'countries' | 'creatorTypes' | 'missingCountry' | 'missingType'
        > & { missingCountry: number; missingType: number }
      >(sql`
        select
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and ${hasContactExpr}) as "withEmail",
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and ${hasContactExpr} and not (${contactedExpr})) as "readyToSend",
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and ${hasContactExpr} and ${contactedExpr}) as "contacted",
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and exists (
              select 1 from ${messages} where ${formalFirstMail} and ${messages.status} = 'sent'
            )) as "sent",
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and not (${hasContactExpr})) as "missingEmail",
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and ${hasContactExpr} and created_at >= ${since}) as "todayWithEmail",
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and country is null) as "missingCountry",
          (select count(*)::int from ${creators}
            where product = ${product} and deleted_at is null and creator_type is null) as "missingType",
          ${
            dailyEmailGoal > 0
              ? sql`${dailyEmailGoal}::int`
              : sql`coalesce((select sum((settings->>'limit')::int)::int from ${outreach.discoveryRules}
              where product = ${product} and (settings->>'enabled')::boolean = true), 0)`
          } as "dailyEmailGoal"
      `),
      db.execute<{ code: string; count: number }>(sql`
        select country as code, count(*)::int as count
        from ${creators}
        where product = ${product} and deleted_at is null and country is not null
        group by country
        order by count desc, country asc
      `),
      db.execute<{ type: string; count: number }>(sql`
        select creator_type as type, count(*)::int as count
        from ${creators}
        where product = ${product} and deleted_at is null and creator_type is not null
        group by creator_type
        order by count desc, creator_type asc
      `),
    ]);
    const base = rows[0] ?? {
      withEmail: 0,
      readyToSend: 0,
      contacted: 0,
      sent: 0,
      missingEmail: 0,
      todayWithEmail: 0,
      dailyEmailGoal: 0,
      missingCountry: 0,
      missingType: 0,
    };
    return {
      ...base,
      countries: countryRows.rows,
      creatorTypes: typeRows.rows,
    };
  }

  list(
    product: string,
    filters: {
      before?: string;
      q?: string;
      contact?: 'available' | 'missing';
      outreachStatus?: CreatorOutreachStatus;
      country?: string;
      creatorType?: string;
    },
  ) {
    const { before, q, contact, outreachStatus, country, creatorType } =
      filters;
    const db = this.database.db;
    const hasContact = sql`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), nullif(${creators.email}, '')) is not null`;
    const resolvedEmail = sql<string>`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), ${creators.email})`;
    const firstMail = db
      .select({
        status: messages.status,
        sentAt: messages.sentAt,
        sentMail: (outreachStatus === 'sent'
          ? sql<
              Creator['sentMail']
            >`jsonb_build_object('id', ${messages.id}, 'subject', ${messages.subject}, 'excerpt', left(${messages.body}, 180))`
          : sql<Creator['sentMail']>`null`
        ).as('sent_mail'),
      })
      .from(messages)
      .where(formalFirstMail)
      .orderBy(
        desc(sql`${messages.status} = 'sent'`),
        desc(sql`${messages.status} in ('queued', 'sending', 'uncertain')`),
        desc(messages.createdAt),
        desc(messages.id),
      )
      .limit(1)
      .as('first_mail');
    const outreachState = sql<CreatorOutreachState>`coalesce(${firstMail.status}, 'unsent')`;
    const canStart = sql`${outreachState} in ('unsent', 'failed', 'stopped')`;
    return db
      .select({
        ...creatorFields,
        email: resolvedEmail,
        unsubscribed: sql<boolean>`exists (select 1 from ${outreach.unsubscribes} where ${outreach.unsubscribes.recipient} = ${resolvedEmail})`,
        hasContact: sql<boolean>`${hasContact}`,
        outreachState,
        outreachSentAt: firstMail.sentAt,
        sentMail: sql<Creator['sentMail']>`"first_mail"."sent_mail"`,
      })
      .from(creators)
      .leftJoinLateral(firstMail, sql`true`)
      .where(
        and(
          eq(creators.product, product),
          isNull(creators.deletedAt),
          q
            ? sql`strpos(lower(concat_ws(' ', ${creators.name}, ${creators.link}, ${creators.youtubeSource}->>'keyword', ${creators.creatorType}, ${creators.country}, ${resolvedEmail})), lower(${q})) > 0`
            : undefined,
          country
            ? country === '__empty__'
              ? isNull(creators.country)
              : eq(creators.country, country.toUpperCase())
            : undefined,
          creatorType
            ? creatorType === '__empty__'
              ? isNull(creators.creatorType)
              : eq(creators.creatorType, creatorType)
            : undefined,
          contact
            ? contact === 'available'
              ? hasContact
              : sql`not (${hasContact})`
            : undefined,
          outreachStatus
            ? outreachStatus === 'unsent'
              ? canStart
              : outreachStatus === 'contacted'
                ? sql`not (${canStart})`
                : sql`${outreachState} = ${outreachStatus}`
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

  async readyIds(
    product: string,
    filters: {
      q?: string;
      country?: string;
      creatorType?: string;
    },
  ): Promise<CreatorReadyIdsResult> {
    const { q, country, creatorType } = filters;
    const db = this.database.db;
    const hasContact = sql`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), nullif(${creators.email}, '')) is not null`;
    const resolvedEmail = sql<string>`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), ${creators.email})`;
    const firstMail = db
      .select({ status: messages.status })
      .from(messages)
      .where(formalFirstMail)
      .orderBy(
        desc(sql`${messages.status} = 'sent'`),
        desc(sql`${messages.status} in ('queued', 'sending', 'uncertain')`),
        desc(messages.createdAt),
        desc(messages.id),
      )
      .limit(1)
      .as('first_mail');
    const outreachState = sql<CreatorOutreachState>`coalesce(${firstMail.status}, 'unsent')`;
    const condition = and(
      eq(creators.product, product),
      isNull(creators.deletedAt),
      hasContact,
      sql`not exists (select 1 from ${outreach.unsubscribes} where ${outreach.unsubscribes.recipient} = ${resolvedEmail})`,
      sql`${outreachState} in ('unsent', 'failed', 'stopped')`,
      q
        ? sql`strpos(lower(concat_ws(' ', ${creators.name}, ${creators.link}, ${creators.youtubeSource}->>'keyword', ${creators.creatorType}, ${creators.country}, ${resolvedEmail})), lower(${q})) > 0`
        : undefined,
      country
        ? country === '__empty__'
          ? isNull(creators.country)
          : eq(creators.country, country.toUpperCase())
        : undefined,
      creatorType
        ? creatorType === '__empty__'
          ? isNull(creators.creatorType)
          : eq(creators.creatorType, creatorType)
        : undefined,
    );
    const [countRow, rows] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(creators)
        .leftJoinLateral(firstMail, sql`true`)
        .where(condition),
      db
        .select({ id: creators.id })
        .from(creators)
        .leftJoinLateral(firstMail, sql`true`)
        .where(condition)
        .orderBy(desc(creators.createdAt), desc(creators.id))
        .limit(500),
    ]);
    return {
      total: countRow[0]?.count ?? rows.length,
      ids: rows.map((row) => row.id),
    };
  }

  async updateProfile(
    product: string,
    id: string,
    input: CreatorProfileUpdateInput,
  ) {
    const patch: Partial<typeof creators.$inferInsert> = {};
    if (input.country !== undefined) patch.country = input.country;
    if (input.creatorType !== undefined) patch.creatorType = input.creatorType;
    const [updated] = await this.database.db
      .update(creators)
      .set(patch)
      .where(
        and(
          eq(creators.product, product),
          eq(creators.id, id),
          isNull(creators.deletedAt),
        ),
      )
      .returning({
        id: creators.id,
        country: creators.country,
        creatorType: creators.creatorType,
      });
    if (!updated) throw new NotFoundException('创作者记录不存在');
    return updated;
  }

  async bulkUpdateProfile(
    product: string,
    actorId: string,
    input: CreatorBulkProfileUpdateInput,
  ) {
    const patch: Partial<typeof creators.$inferInsert> = {};
    if (input.country !== undefined) patch.country = input.country;
    if (input.creatorType !== undefined) patch.creatorType = input.creatorType;
    const updated = await this.database.db
      .update(creators)
      .set(patch)
      .where(
        and(
          eq(creators.product, product),
          inArray(creators.id, input.creatorIds),
          isNull(creators.deletedAt),
        ),
      )
      .returning({ id: creators.id });
    if (updated.length) {
      await this.database.db.insert(growth.auditLog).values({
        actorId,
        objectId: product,
        action: 'outreach.creators.bulk_profile',
        details: {
          count: updated.length,
          country: input.country,
          creatorType: input.creatorType,
        },
      });
    }
    return { updated: updated.length };
  }

  async enrichProfiles(product: string): Promise<CreatorEnrichProfilesResult> {
    const apiKey = process.env.YOUTUBE_DATA_API_KEY?.trim();
    const db = this.database.db;
    const missingCondition = and(
      eq(creators.product, product),
      isNull(creators.deletedAt),
      sql`(${creators.country} is null or ${creators.creatorType} is null)`,
    );
    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(creators)
      .where(missingCondition);
    const totalMissing = countRow?.count ?? 0;
    if (!totalMissing) {
      return { scanned: 0, updatedCountry: 0, updatedType: 0, remaining: 0 };
    }
    const batch = await db
      .select({
        id: creators.id,
        name: creators.name,
        country: creators.country,
        creatorType: creators.creatorType,
        youtubeSource: creators.youtubeSource,
      })
      .from(creators)
      .where(missingCondition)
      .orderBy(asc(creators.createdAt), asc(creators.id))
      .limit(200);

    const youtubeChannelIds = batch
      .map((row) => row.youtubeSource?.channelId)
      .filter((id): id is string => Boolean(id));
    let profiles = new Map<
      string,
      Awaited<ReturnType<typeof fetchYouTubeChannelProfiles>> extends Map<
        string,
        infer V
      >
        ? V
        : never
    >();
    if (youtubeChannelIds.length && apiKey) {
      try {
        profiles = await fetchYouTubeChannelProfiles(apiKey, youtubeChannelIds);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message.includes('未配置') || message.includes('请求受限')) {
          throw new ServiceUnavailableException(message);
        }
      }
    }

    let updatedCountry = 0;
    let updatedType = 0;
    for (const row of batch) {
      const yt = row.youtubeSource?.channelId
        ? profiles.get(row.youtubeSource.channelId)
        : undefined;
      const nextCountry =
        row.country ??
        yt?.country ??
        normalizeCountryCode(row.youtubeSource?.country) ??
        null;
      const nextType =
        row.creatorType ??
        inferCreatorType({
          name: yt?.title || row.name,
          description: yt?.description,
          videoTitle: row.youtubeSource?.videoTitle,
          keyword: row.youtubeSource?.keyword,
        });
      const patch: Partial<typeof creators.$inferInsert> = {};
      if (!row.country && nextCountry) {
        patch.country = nextCountry;
        updatedCountry++;
      }
      if (!row.creatorType && nextType) {
        patch.creatorType = nextType;
        updatedType++;
      }
      if (yt && row.youtubeSource) {
        const enrichedSource: YouTubeSource = {
          ...row.youtubeSource,
          country: yt.country ?? row.youtubeSource.country ?? null,
          defaultLanguage:
            yt.defaultLanguage ?? row.youtubeSource.defaultLanguage ?? null,
        };
        patch.youtubeSource = enrichedSource;
      }
      if (Object.keys(patch).length > 0) {
        await db
          .update(creators)
          .set(patch)
          .where(and(eq(creators.id, row.id), eq(creators.product, product)));
      }
    }

    return {
      scanned: batch.length,
      updatedCountry,
      updatedType,
      remaining: Math.max(0, totalMissing - batch.length),
    };
  }

  async export(product: string, actorId: string) {
    const db = this.database.db;
    const rows = await db
      .select({
        link: creators.link,
        name: creators.name,
        email: creators.email,
        country: creators.country,
        creatorType: creators.creatorType,
        engagement: creators.engagement,
        youtubeSource: creators.youtubeSource,
      })
      .from(creators)
      .where(and(eq(creators.product, product), isNull(creators.deletedAt)))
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
        'country',
        'creator_type',
        'contact_source',
        'youtube_keyword',
        'collected_at',
      ],
      ...rows.map((row) => [
        row.link,
        row.name,
        row.engagement?.contact?.email ?? row.email,
        row.country ?? '',
        row.creatorType ?? '',
        row.engagement?.contact?.source ?? '',
        row.youtubeSource?.keyword ?? '',
        row.youtubeSource?.collectedAt ?? '',
      ]),
    ]);
  }

  async remove(product: string, id: string, actorId: string) {
    return this.database.db.transaction(async (tx) => {
      const match = and(eq(creators.product, product), eq(creators.id, id));
      const [removed] = await tx
        .update(creators)
        .set({ deletedAt: new Date() })
        .where(and(match, isNull(creators.deletedAt)))
        .returning({ id: creators.id });
      if (!removed) {
        const [existing] = await tx
          .select({ id: creators.id })
          .from(creators)
          .where(match);
        if (!existing) throw new NotFoundException('创作者记录不存在');
        return existing;
      }
      await tx.insert(growth.auditLog).values({
        actorId,
        action: 'outreach.creators.delete',
        objectId: id,
        details: { product },
      });
      return removed;
    });
  }

  async youtubeSource(product: string, id: string) {
    const [creator] = await this.database.db
      .select({ source: creators.youtubeSource })
      .from(creators)
      .where(
        and(
          eq(creators.id, id),
          eq(creators.product, product),
          isNull(creators.deletedAt),
        ),
      );
    if (!creator) throw new NotFoundException('创作者记录不存在');
    if (!creator.source)
      throw new BadRequestException('此档案没有可查询的 YouTube 频道来源');
    return creator.source;
  }

  async enrichMissingEmails(
    product: string,
    options: { limit: number; offset: number },
  ): Promise<CreatorEnrichEmailsResult> {
    const apiKey = process.env.YOUTUBE_DATA_API_KEY?.trim();
    if (!apiKey)
      throw new ServiceUnavailableException(
        '尚未配置 YouTube 数据源，请联系管理员',
      );
    const db = this.database.db;
    const missingCondition = and(
      eq(creators.product, product),
      isNull(creators.deletedAt),
      sql`${creators.youtubeSource} is not null`,
      sql`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), nullif(${creators.email}, '')) is null`,
    );
    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(creators)
      .where(missingCondition);
    const totalMissing = countRow?.count ?? 0;
    const batch = await db
      .select({
        id: creators.id,
        name: creators.name,
        youtubeSource: creators.youtubeSource,
      })
      .from(creators)
      .where(missingCondition)
      .orderBy(asc(creators.createdAt), asc(creators.id))
      .limit(options.limit)
      .offset(options.offset);

    const items: CreatorEnrichEmailsResult['items'] = [];
    const concurrency = 4;
    let index = 0;
    let fatalError: string | null = null;
    const worker = async () => {
      while (index < batch.length && !fatalError) {
        const current = batch[index++];
        if (!current?.youtubeSource) continue;
        try {
          const contacts = await discoverYouTubeContacts(
            apiKey,
            current.youtubeSource.channelId,
            {
              videoId: current.youtubeSource.videoId,
              scanExternalLinks: true,
            },
          );
          const best = pickBestPublicContact(contacts);
          if (!best) continue;
          const contact: CreatorEngagement['contact'] = {
            email: best.email,
            source: best.source,
            kind: '未知',
          };
          const [updated] = await db
            .update(creators)
            .set({
              email: best.email,
              engagement: sql`coalesce(${creators.engagement}, '{"draft":null,"cooperation":null}'::jsonb)
                || jsonb_build_object('contact', ${JSON.stringify(contact)}::jsonb,
                  'revision', coalesce((${creators.engagement}->>'revision')::integer, 0) + 1)`,
            })
            .where(
              and(
                eq(creators.id, current.id),
                eq(creators.product, product),
                isNull(creators.deletedAt),
                sql`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), nullif(${creators.email}, '')) is null`,
              ),
            )
            .returning({ id: creators.id });
          if (updated) {
            items.push({
              id: current.id,
              name: current.name,
              email: best.email,
              source: best.source,
            });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : '';
          if (message.includes('未配置') || message.includes('请求受限')) {
            fatalError = message;
            return;
          }
          // skip individual creator lookup errors so batch completes cleanly
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, batch.length) }, () =>
        worker(),
      ),
    );
    if (fatalError && items.length === 0) {
      throw new ServiceUnavailableException(fatalError);
    }

    const scanned = batch.length;
    const enriched = items.length;
    const remaining = Math.max(0, totalMissing - options.offset - scanned);
    const nextOffset = remaining > 0 ? options.offset + scanned - enriched : 0;
    return { scanned, enriched, remaining, nextOffset, items };
  }

  batch(product: string, id: string) {
    return this.database.db
      .select()
      .from(batches)
      .where(and(eq(batches.product, product), eq(batches.id, id)));
  }

  async saveEngagement(product: string, id: string, input: CreatorEngagement) {
    const match = and(
      eq(creators.product, product),
      eq(creators.id, id),
      isNull(creators.deletedAt),
    );
    const db = this.database.db;
    const [saved] = await db
      .update(creators)
      .set({
        email: input.contact?.email ?? '',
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
      const target = and(
        eq(creators.id, id),
        eq(creators.product, product),
        isNull(creators.deletedAt),
      );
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
    contactSource?: string,
  ) {
    const normalizedLink = normalizeCreatorLink(input.link)!;
    const country =
      normalizeCountryCode(input.country) ??
      normalizeCountryCode(youtubeSource?.country) ??
      null;
    const creatorType =
      input.creatorType ||
      inferCreatorType({
        name: input.name,
        videoTitle: youtubeSource?.videoTitle,
        keyword: youtubeSource?.keyword,
      }) ||
      null;
    return this.database.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(creators)
        .values({
          ...input,
          country,
          creatorType,
          normalizedLink,
          product,
          actorId,
          youtubeSource,
          engagement: initialEngagement(
            input.email,
            contactSource || normalizedLink,
          ),
        })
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
      if (creator?.deletedAt)
        throw new ConflictException('此频道已从资源库删除');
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
                  engagement: initialEngagement(
                    input.email,
                    input.normalizedLink,
                  ),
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
            .select({
              key: creators.normalizedLink,
              id: creators.id,
              deletedAt: creators.deletedAt,
            })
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
      const byKey = new Map(existing.map((row) => [row.key, row]));
      const seen = new Set<string>();
      const rows = parsed.map(({ result, input }): CsvRow => {
        if (!input) return result;
        const key = input.normalizedLink;
        const creator = byKey.get(key);
        if (creator?.deletedAt)
          return {
            ...result,
            status: 'failed',
            reason: '此频道已从资源库删除',
          };
        const creatorId = creator?.id;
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
