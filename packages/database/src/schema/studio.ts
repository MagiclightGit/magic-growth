import { sql } from 'drizzle-orm';
import type { SocialPlatform, SocialPublish } from '@guangmo/contracts';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  MagicLightRegion,
  RemixReference,
  StudioCategory,
  StudioCloneGenerationStatus,
  StudioCloneProductImage,
  StudioCloneResult,
  StudioCloneRunStatus,
  StudioEventSource,
  StudioQcReport,
  StudioRuleDraftInput,
  StudioRulePreview,
  StudioRuleWeights,
  StudioSegment,
} from '@guangmo/contracts';
import { user } from './auth.js';
import { intelligence } from './growth.js';
import { products } from './products.js';

export const studioEvents = pgTable(
  'studio_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    title: text('title').notNull(),
    region: text('region').notNull().default('US'),
    category: text('category').notNull(),
    summary: text('summary').notNull(),
    factVersion: integer('fact_version').notNull().default(1),
    verified: boolean('verified').notNull().default(false),
    sources: jsonb('sources')
      .$type<StudioEventSource[]>()
      .notNull()
      .default([]),
    intelligenceId: uuid('intelligence_id').references(() => intelligence.id, {
      onDelete: 'set null',
    }),
    createdBy: text('created_by').references(() => user.id),
    capturedAt: timestamp('captured_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_events_product_idx').on(t.product),
    index('studio_events_category_idx').on(t.category),
  ],
);

export const studioObservations = pgTable(
  'studio_observations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => studioEvents.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    metric: text('metric').notNull(),
    value: doublePrecision('value'),
    windowKey: text('window_key').notNull(),
    capturedAt: timestamp('captured_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_observations_event_idx').on(t.eventId),
    index('studio_observations_window_idx').on(t.windowKey),
  ],
);

export const studioRuleVersions = pgTable(
  'studio_rule_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    version: integer('version').notNull(),
    weights: jsonb('weights').$type<StudioRuleWeights>().notNull(),
    categories: jsonb('categories').$type<StudioCategory[]>().notNull(),
    timezone: text('timezone').notNull().default('America/New_York'),
    dailyHour: integer('daily_hour').notNull().default(9),
    dailyMinute: integer('daily_minute').notNull().default(0),
    dailyTopN: integer('daily_top_n').notNull().default(5),
    burstEnabled: boolean('burst_enabled').notNull().default(true),
    burstIntervalHours: integer('burst_interval_hours').notNull().default(3),
    burstMaxPerWindow: integer('burst_max_per_window').notNull().default(1),
    burstMinDelta: doublePrecision('burst_min_delta').notNull().default(100),
    burstBaselineFloor: doublePrecision('burst_baseline_floor')
      .notNull()
      .default(50),
    autoIngestToLibrary: boolean('auto_ingest_to_library')
      .notNull()
      .default(true),
    dailyBudgetCents: integer('daily_budget_cents').notNull().default(0),
    minTemplateSamples: integer('min_template_samples').notNull().default(5),
    effectiveAt: timestamp('effective_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_rule_product_version').on(t.product, t.version),
    index('studio_rule_product_idx').on(t.product),
  ],
);

export const studioRulePreviews = pgTable(
  'studio_rule_previews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    inputHash: text('input_hash').notNull(),
    draft: jsonb('draft').$type<StudioRuleDraftInput>().notNull(),
    previewResult: jsonb('preview_result')
      .$type<Omit<StudioRulePreview, 'previewId' | 'inputHash' | 'expiresAt'>>()
      .notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('studio_rule_previews_product_idx').on(t.product)],
);

export const studioTemplates = pgTable(
  'studio_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    name: text('name').notNull(),
    status: text('status').notNull().default('candidate'),
    autoAdopt: boolean('auto_adopt').notNull().default(false),
    currentVersionId: uuid('current_version_id'),
    revision: integer('revision').notNull().default(0),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_templates_product_idx').on(t.product),
    index('studio_templates_status_idx').on(t.status),
  ],
);

export const studioTemplateVersions = pgTable(
  'studio_template_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => studioTemplates.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    hook: text('hook').notNull(),
    sequence: text('sequence').notNull(),
    categories: jsonb('categories').$type<StudioCategory[]>().notNull(),
    variables: jsonb('variables').$type<string[]>().notNull().default([]),
    durationSec: integer('duration_sec').notNull().default(45),
    source: text('source').notNull().default('团队自建'),
    canvasBinding: text('canvas_binding').notNull().default(''),
    canvasVerified: boolean('canvas_verified').notNull().default(false),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_template_version_unique').on(t.templateId, t.version),
    index('studio_template_versions_template_idx').on(t.templateId),
  ],
);

export const studioIdeas = pgTable(
  'studio_ideas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    title: text('title').notNull(),
    sourceType: text('source_type').notNull().default('own_idea'),
    platform: text('platform').notNull().default(''),
    referenceUrl: text('reference_url'),
    notes: text('notes').notNull().default(''),
    hook: text('hook').notNull().default(''),
    structure: text('structure').notNull().default(''),
    views: integer('views'),
    growthRate: text('growth_rate'),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    saved: boolean('saved').notNull().default(false),
    promotedTemplateId: uuid('promoted_template_id').references(
      () => studioTemplates.id,
      { onDelete: 'set null' },
    ),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_ideas_product_idx').on(t.product),
    index('studio_ideas_saved_idx').on(t.saved),
  ],
);

export const studioProductionJobs = pgTable(
  'studio_production_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    origin: text('origin').notNull(),
    windowKey: text('window_key').notNull(),
    eventId: uuid('event_id').references(() => studioEvents.id, {
      onDelete: 'set null',
    }),
    ideaId: uuid('idea_id').references(() => studioIdeas.id, {
      onDelete: 'set null',
    }),
    factVersion: integer('fact_version').notNull().default(1),
    factSnapshot: jsonb('fact_snapshot')
      .$type<{
        title: string;
        summary: string;
        sources: StudioEventSource[];
      } | null>()
      .default(null),
    ruleVersionId: uuid('rule_version_id').references(
      () => studioRuleVersions.id,
      { onDelete: 'set null' },
    ),
    templateVersionId: uuid('template_version_id').references(
      () => studioTemplateVersions.id,
      { onDelete: 'set null' },
    ),
    angle: text('angle').notNull(),
    selectionReason: text('selection_reason').notNull().default(''),
    editRequest: text('edit_request'),
    editScene: text('edit_scene'),
    targetVideoId: uuid('target_video_id'),
    baseRevisionId: uuid('base_revision_id'),
    providerTaskId: text('provider_task_id'),
    productionState: text('production_state')
      .notNull()
      .default('pending_verification'),
    script: text('script'),
    segments: jsonb('segments').$type<StudioSegment[]>().notNull().default([]),
    mediaUrl: text('media_url'),
    coverUrl: text('cover_url'),
    durationSec: integer('duration_sec'),
    qcReport: jsonb('qc_report').$type<StudioQcReport | null>().default(null),
    estimatedCostCents: integer('estimated_cost_cents').notNull().default(0),
    reservedCostCents: integer('reserved_cost_cents').notNull().default(0),
    actualCostCents: integer('actual_cost_cents'),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_jobs_product_idx').on(t.product),
    index('studio_jobs_state_idx').on(t.productionState),
    index('studio_jobs_window_idx').on(t.product, t.windowKey),
  ],
);

export const studioVideos = pgTable(
  'studio_videos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    jobId: uuid('job_id').references(() => studioProductionJobs.id, {
      onDelete: 'set null',
    }),
    eventId: uuid('event_id').references(() => studioEvents.id, {
      onDelete: 'set null',
    }),
    factVersion: integer('fact_version').notNull().default(1),
    ruleVersionId: uuid('rule_version_id').references(
      () => studioRuleVersions.id,
      { onDelete: 'set null' },
    ),
    templateId: uuid('template_id').references(() => studioTemplates.id, {
      onDelete: 'set null',
    }),
    templateVersionId: uuid('template_version_id').references(
      () => studioTemplateVersions.id,
      { onDelete: 'set null' },
    ),
    origin: text('origin').notNull(),
    angle: text('angle').notNull(),
    title: text('title').notNull(),
    editorialStatus: text('editorial_status').notNull().default('unprocessed'),
    productionState: text('production_state').notNull().default('ready'),
    factStale: boolean('fact_stale').notNull().default(false),
    selectionReason: text('selection_reason').notNull().default(''),
    sources: jsonb('sources')
      .$type<StudioEventSource[]>()
      .notNull()
      .default([]),
    qcReport: jsonb('qc_report').$type<StudioQcReport | null>().default(null),
    currentRevisionId: uuid('current_revision_id'),
    revision: integer('revision').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_videos_product_idx').on(t.product),
    index('studio_videos_editorial_idx').on(t.editorialStatus),
    index('studio_videos_event_idx').on(t.eventId),
  ],
);

export const studioVideoRevisions = pgTable(
  'studio_video_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    videoId: uuid('video_id')
      .notNull()
      .references(() => studioVideos.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'),
    jobId: uuid('job_id').references(() => studioProductionJobs.id, {
      onDelete: 'set null',
    }),
    version: integer('version').notNull(),
    mediaUrl: text('media_url'),
    coverUrl: text('cover_url'),
    durationSec: integer('duration_sec'),
    script: text('script').notNull().default(''),
    segments: jsonb('segments').$type<StudioSegment[]>().notNull().default([]),
    editRequest: text('edit_request'),
    editScene: text('edit_scene'),
    providerTaskId: text('provider_task_id'),
    renderStatus: text('render_status').notNull().default('ready'),
    error: text('error'),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_video_revision_unique').on(t.videoId, t.version),
    index('studio_video_revisions_video_idx').on(t.videoId),
  ],
);

export const studioPublications = pgTable(
  'studio_publications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    videoId: uuid('video_id')
      .notNull()
      .references(() => studioVideos.id, { onDelete: 'cascade' }),
    videoRevisionId: uuid('video_revision_id')
      .notNull()
      .references(() => studioVideoRevisions.id, { onDelete: 'cascade' }),
    templateVersionId: uuid('template_version_id').references(
      () => studioTemplateVersions.id,
      { onDelete: 'set null' },
    ),
    platform: text('platform').notNull(),
    account: text('account').notNull(),
    url: text('url').notNull(),
    canonicalUrl: text('canonical_url').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    windowHours: integer('window_hours').notNull().default(24),
    views: integer('views').notNull(),
    follows: integer('follows'),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_publication_idempotent').on(
      t.videoRevisionId,
      t.platform,
      t.account,
      t.canonicalUrl,
    ),
    index('studio_publications_video_idx').on(t.videoId),
    index('studio_publications_template_ver_idx').on(t.templateVersionId),
  ],
);

export const studioBudgetLedger = pgTable(
  'studio_budget_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    jobId: uuid('job_id')
      .notNull()
      .references(() => studioProductionJobs.id, { onDelete: 'cascade' }),
    entryType: text('entry_type').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('USD'),
    providerBillingRef: text('provider_billing_ref'),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_budget_product_idx').on(t.product, t.createdAt),
    uniqueIndex('studio_budget_job_type_unique').on(t.jobId, t.entryType),
  ],
);

export const studioScheduleWindows = pgTable(
  'studio_schedule_windows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    kind: text('kind').notNull(),
    windowKey: text('window_key').notNull(),
    ruleVersionId: uuid('rule_version_id').references(
      () => studioRuleVersions.id,
      { onDelete: 'set null' },
    ),
    status: text('status').notNull().default('completed'),
    jobsCreated: integer('jobs_created').notNull().default(0),
    skipReason: text('skip_reason'),
    executedAt: timestamp('executed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_schedule_window_once').on(
      t.product,
      t.kind,
      t.windowKey,
    ),
  ],
);

export const studioMagiclightConnections = pgTable(
  'studio_magiclight_connections',
  {
    id: text('id').primaryKey(),
    baseUrl: text('base_url').notNull(),
    region: text('region').$type<MagicLightRegion>().notNull().default('en'),
    cdnHost: text('cdn_host')
      .notNull()
      .default('https://cdn2-static.magiclight.ai'),
    credentialsEncrypted: text('credentials_encrypted').notNull(),
    accountUserId: text('account_user_id'),
    accountName: text('account_name'),
    accountEmail: text('account_email'),
    isVip: boolean('is_vip').notNull().default(false),
    creditBalance: integer('credit_balance'),
    status: text('status')
      .$type<'connected' | 'failed' | 'unconfigured'>()
      .notNull()
      .default('unconfigured'),
    error: text('error'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    updatedBy: text('updated_by').references(() => user.id),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export const studioRemixUploads = pgTable('studio_remix_uploads', {
  url: text('url').primaryKey(),
  product: text('product')
    .notNull()
    .references(() => products.id),
  metadata: jsonb('metadata').$type<RemixReference>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const studioCloneRuns = pgTable(
  'studio_clone_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    remoteTaskId: text('remote_task_id').notNull().unique(),
    title: text('title').notNull().default(''),
    sourceVideoUrl: text('source_video_url').notNull(),
    remixReferences: jsonb('remix_references')
      .$type<RemixReference[]>()
      .notNull()
      .default([]),
    trimStartSec: doublePrecision('trim_start_sec').notNull().default(0),
    trimEndSec: doublePrecision('trim_end_sec').notNull().default(15),
    durationSec: doublePrecision('duration_sec'),
    language: text('language').notNull().default('en'),
    productName: text('product_name').notNull().default(''),
    sellingPoints: jsonb('selling_points')
      .$type<string[]>()
      .notNull()
      .default([]),
    requirements: text('requirements').notNull().default(''),
    productImages: jsonb('product_images')
      .$type<StudioCloneProductImage[]>()
      .notNull()
      .default([]),
    runStatus: text('run_status')
      .$type<StudioCloneRunStatus>()
      .notNull()
      .default('parsing'),
    stage: text('stage'),
    analysisResult: jsonb('analysis_result')
      .$type<StudioCloneResult | null>()
      .default(null),
    errorMessage: text('error_message').notNull().default(''),
    generationStatus: text('generation_status')
      .$type<StudioCloneGenerationStatus>()
      .notNull()
      .default('idle'),
    generationTaskId: text('generation_task_id'),
    generationModel: text('generation_model').notNull().default(''),
    generationRatio: text('generation_ratio').notNull().default('9:16'),
    generationResolution: text('generation_resolution')
      .notNull()
      .default('720'),
    generationDurationSec: integer('generation_duration_sec'),
    outputVideoUrl: text('output_video_url'),
    generationErrorMessage: text('generation_error_message')
      .notNull()
      .default(''),
    qcReport: jsonb('qc_report').$type<StudioQcReport | null>().default(null),
    videoId: uuid('video_id').references(() => studioVideos.id, {
      onDelete: 'set null',
    }),
    promotedTemplateId: uuid('promoted_template_id').references(
      () => studioTemplates.id,
      { onDelete: 'set null' },
    ),
    createdBy: text('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_clone_runs_product_idx').on(t.product, t.createdAt),
    index('studio_clone_runs_status_idx').on(t.runStatus, t.generationStatus),
  ],
);

export const socialTeams = pgTable('studio_social_teams', {
  product: text('product')
    .primaryKey()
    .references(() => products.id),
  teamId: text('team_id').notNull().unique(),
});
export const socialPool = pgTable('studio_social_pool', {
  teamId: text('team_id').primaryKey(),
  product: text('product')
    .notNull()
    .references(() => socialTeams.product),
  imported: boolean('imported').notNull().default(true),
});
export const socialSlots = pgTable(
  'studio_social_slots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    platform: text('platform').$type<SocialPlatform>(),
    teamId: text('team_id').references(() => socialPool.teamId),
    identity: text('identity').unique(),
    expires: timestamp('expires', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('social_slot_destination').on(table.teamId, table.platform),
  ],
);
export const socialJobs = pgTable(
  'studio_social_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: text('team_id').references(() => socialPool.teamId),
    product: text('product')
      .notNull()
      .references(() => socialTeams.product),
    videoId: uuid('video_id')
      .notNull()
      .references(() => studioVideos.id, { onDelete: 'cascade' }),
    revisionId: uuid('revision_id')
      .notNull()
      .references(() => studioVideoRevisions.id, { onDelete: 'cascade' }),
    actor: text('actor')
      .notNull()
      .references(() => user.id),
    platform: text('platform').$type<SocialPlatform>().notNull(),
    account: text('account').notNull(),
    name: text('name').notNull(),
    content: jsonb('content')
      .$type<
        Omit<
          SocialPublish,
          'product' | 'targets' | 'videoId' | 'revisionId' | 'scheduledAt'
        >
      >()
      .notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    nextAt: timestamp('next_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('queued'),
    postId: text('post_id'),
    url: text('url'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('social_due').on(t.status, t.nextAt),
    index('social_product').on(t.product, t.createdAt),
    uniqueIndex('social_once')
      .on(t.revisionId, t.platform, t.account)
      .where(sql`${t.status} not in ('failed','cancelled')`),
  ],
);

export const tiktokImports = pgTable(
  'studio_tiktok_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    createdBy: text('created_by').notNull(),
    link: text('link').notNull(),
    start: integer('start_sec').notNull(),
    seconds: integer('seconds').notNull(),
    status: text('status')
      .$type<import('@guangmo/contracts').TikTokTask['status']>()
      .notNull()
      .default('queued'),
    clip: jsonb('clip').$type<import('@guangmo/contracts').ImportedClip>(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_tiktok_clip').on(t.product, t.link, t.start, t.seconds),
    index('studio_tiktok_pending').on(t.status, t.updatedAt),
  ],
);
