import { z } from 'zod';
import { productId } from './products.js';
import { webUrl } from './workflow.js';

export const studioCategoryLabels = {
  ai_tools: 'AI 工具与产品',
  tech_business: '科技与商业动态',
  local_service: '本地服务与门店',
  creator_economy: '创作者与社媒趋势',
  consumer_culture: '消费热点与文化',
  competitor_move: '竞品动态',
} as const;
export type StudioCategory = keyof typeof studioCategoryLabels;
export const studioCategorySchema = z.enum(
  Object.keys(studioCategoryLabels) as [StudioCategory, ...StudioCategory[]],
);

export const studioAngleLabels = {
  flash: '事实快报',
  explainer: '原因 / 影响解释',
} as const;
export type StudioAngle = keyof typeof studioAngleLabels;
export const studioAngleSchema = z.enum(['flash', 'explainer']);

export const studioOriginLabels = {
  manual: '手动上传',
  daily_top5: '综合 Top5',
  burst: '飙升热点',
  idea: '灵感库发起',
  clone: '爆款复刻',
  revision: '修改再生成',
} as const;
export type StudioOrigin = keyof typeof studioOriginLabels;
export const studioOriginSchema = z.enum([
  'manual',
  'daily_top5',
  'burst',
  'idea',
  'clone',
  'revision',
]);

export const studioProductionStateLabels = {
  pending_verification: '待核验',
  pending_script: '待脚本',
  pending_assets: '待素材',
  pending_submit: '待提交',
  rendering: '渲染中',
  result_pending: '结果待确认',
  qc: '自动质检',
  ready: '已入库',
  failed: '失败',
  fact_stale: '事实过期',
  deprecated: '已弃用',
} as const;
export type StudioProductionState = keyof typeof studioProductionStateLabels;
export const studioProductionStateSchema = z.enum(
  Object.keys(studioProductionStateLabels) as [
    StudioProductionState,
    ...StudioProductionState[],
  ],
);

export const studioEditorialStatusLabels = {
  unprocessed: '未处理',
  shortlisted: '待发布',
  used: '已使用',
  rejected: '不采用',
} as const;
export type StudioEditorialStatus = keyof typeof studioEditorialStatusLabels;
export const studioEditorialStatusSchema = z.enum([
  'unprocessed',
  'shortlisted',
  'used',
  'rejected',
]);

export const studioTemplateStatusLabels = {
  candidate: '候选',
  testing: '测试中',
  preferred: '优先复用',
  disabled: '停用',
} as const;
export type StudioTemplateStatus = keyof typeof studioTemplateStatusLabels;
export const studioTemplateStatusSchema = z.enum([
  'candidate',
  'testing',
  'preferred',
  'disabled',
]);

export const studioIdeaSourceTypeLabels = {
  trend: '热点机会',
  external_video: '外部高表现视频',
  own_idea: '自己的想法',
} as const;
export type StudioIdeaSourceType = keyof typeof studioIdeaSourceTypeLabels;
export const studioIdeaSourceTypeSchema = z.enum([
  'trend',
  'external_video',
  'own_idea',
]);

export const studioSegmentSchema = z.object({
  key: z.enum(['opening', 'fact', 'explainer', 'ending']),
  label: z.string().trim().min(1).max(40),
  startSec: z.number().min(0).max(600),
  endSec: z.number().min(0).max(600),
  narration: z.string().trim().max(2000),
  caption: z.string().trim().max(500),
  visualCue: z.string().trim().max(500).default(''),
});
export type StudioSegment = z.infer<typeof studioSegmentSchema>;

export const studioQcCheckSchema = z.object({
  key: z.string(),
  label: z.string(),
  passed: z.boolean(),
  detail: z.string(),
});
export type StudioQcCheck = z.infer<typeof studioQcCheckSchema>;

export const studioQcReportSchema = z.object({
  passed: z.boolean(),
  checkedAt: z.iso.datetime(),
  checks: z.array(studioQcCheckSchema),
});
export type StudioQcReport = z.infer<typeof studioQcReportSchema>;

export const studioRuleWeightsSchema = z
  .object({
    search: z.number().int().min(0).max(100),
    media: z.number().int().min(0).max(100),
    social: z.number().int().min(0).max(100),
    spread: z.number().int().min(0).max(100),
  })
  .refine(
    (w) => w.search + w.media + w.social + w.spread > 0,
    '四项权重不能全部为 0',
  );
export type StudioRuleWeights = z.infer<typeof studioRuleWeightsSchema>;

export const studioRuleDraftInput = z.object({
  product: productId,
  weights: studioRuleWeightsSchema,
  categories: z
    .array(studioCategorySchema)
    .min(1, '请至少选择一个题材范围，避免规则静默停产或扩大范围')
    .max(20),
  timezone: z
    .string()
    .trim()
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, '无效时区，请使用标准 IANA 时区（如 America/New_York）')
    .default('America/New_York'),
  dailyHour: z.number().int().min(0).max(23).default(9),
  dailyMinute: z.number().int().min(0).max(59).default(0),
  dailyTopN: z.number().int().min(1).max(10).default(5),
  burstEnabled: z.boolean().default(true),
  burstIntervalHours: z.number().int().min(1).max(24).default(3),
  burstMaxPerWindow: z.number().int().min(1).max(3).default(1),
  burstMinDelta: z.number().min(0).max(1000000).default(100),
  burstBaselineFloor: z.number().min(1).max(1000000).default(50),
  autoIngestToLibrary: z.boolean().default(true),
  dailyBudgetCents: z.number().int().min(0).max(100_000_000).default(0),
  minTemplateSamples: z.number().int().min(1).max(1000).default(5),
});
export type StudioRuleDraftInput = z.infer<typeof studioRuleDraftInput>;

export const studioRuleSaveInput = studioRuleDraftInput.extend({
  previewId: z.uuid('请先预览新规则，再确认下批生效'),
});
export type StudioRuleSaveInput = z.infer<typeof studioRuleSaveInput>;

export const studioEventSourceSchema = z.object({
  url: webUrl,
  title: z.string().trim().max(300).default(''),
  publisher: z.string().trim().max(120).default(''),
  publishedAt: z.string().trim().max(64).nullable().default(null),
  excerpt: z.string().trim().max(2000).default(''),
});
export type StudioEventSource = z.infer<typeof studioEventSourceSchema>;

export const studioEventInput = z.object({
  product: productId,
  title: z
    .string()
    .trim()
    .min(2, '事件标题至少需要 2 个字符')
    .max(200, '事件标题不能超过 200 个字符'),
  region: z.enum(['US', 'UK', 'EU', 'Global']).default('US'),
  category: studioCategorySchema,
  summary: z.string().trim().min(5, '事件摘要至少需要 5 个字符').max(4000),
  verified: z.boolean().default(false),
  sources: z.array(studioEventSourceSchema).max(20).default([]),
  intelligenceId: z.uuid().nullable().optional(),
});
export type StudioEventInput = z.infer<typeof studioEventInput>;

export const studioEventFactUpdateInput = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  summary: z.string().trim().min(5).max(4000),
  verified: z.boolean().optional(),
  sources: z.array(studioEventSourceSchema).max(20).optional(),
  coreFactChanged: z.boolean().default(true),
  reason: z.string().trim().min(2, '请填写事实更新说明').max(500),
});
export type StudioEventFactUpdateInput = z.infer<
  typeof studioEventFactUpdateInput
>;

export const studioObservationInput = z.object({
  source: z.string().trim().min(1, '请填写观测来源').max(120),
  metric: z.enum(['search', 'media', 'social', 'spread']),
  value: z.number().finite().min(0).nullable(),
  windowKey: z.string().trim().min(1).max(64),
  capturedAt: z.iso.datetime().optional(),
});
export type StudioObservationInput = z.infer<typeof studioObservationInput>;

export const studioTemplateInput = z.object({
  product: productId,
  name: z
    .string()
    .trim()
    .min(2, '模板名称至少需要 2 个字符')
    .max(120, '模板名称不能超过 120 个字符'),
  hook: z
    .string()
    .trim()
    .min(2, '请填写开头钩子')
    .max(1000, '开头钩子不能超过 1000 个字符'),
  sequence: z
    .string()
    .trim()
    .min(2, '请填写正文结构')
    .max(4000, '正文结构不能超过 4000 个字符'),
  categories: z
    .array(studioCategorySchema)
    .min(1, '请至少选择一个适用题材')
    .max(20),
  variables: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  durationSec: z.number().int().min(5).max(300).default(45),
  source: z.string().trim().max(300).default('团队自建'),
  canvasBinding: z.string().trim().max(200).default(''),
  canvasVerified: z.boolean().default(false),
});
export type StudioTemplateInput = z.infer<typeof studioTemplateInput>;

export const studioTemplateVersionInput = studioTemplateInput.omit({
  product: true,
  name: true,
});
export type StudioTemplateVersionInput = z.infer<
  typeof studioTemplateVersionInput
>;

export const studioTemplateStatusInput = z.object({
  status: studioTemplateStatusSchema,
  autoAdopt: z.boolean(),
  revision: z.number().int().min(0),
});
export type StudioTemplateStatusInput = z.infer<
  typeof studioTemplateStatusInput
>;

export const studioIdeaInput = z.object({
  product: productId,
  title: z
    .string()
    .trim()
    .min(2, '灵感名称至少需要 2 个字符')
    .max(200, '灵感名称不能超过 200 个字符'),
  sourceType: studioIdeaSourceTypeSchema.default('own_idea'),
  platform: z.string().trim().max(80).default(''),
  referenceUrl: webUrl.nullable().optional(),
  notes: z.string().trim().max(4000).default(''),
  hook: z.string().trim().max(1000).default(''),
  structure: z.string().trim().max(2000).default(''),
  views: z.number().int().min(0).nullable().optional(),
  growthRate: z.string().trim().max(64).nullable().optional(),
  capturedAt: z.iso.datetime().nullable().optional(),
  saved: z.boolean().default(false),
});
export type StudioIdeaInput = z.infer<typeof studioIdeaInput>;

export const studioIdeaUpdateInput = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  notes: z.string().trim().max(4000).optional(),
  hook: z.string().trim().max(1000).optional(),
  structure: z.string().trim().max(2000).optional(),
  saved: z.boolean().optional(),
});
export type StudioIdeaUpdateInput = z.infer<typeof studioIdeaUpdateInput>;

export const studioIdeaProduceInput = z.object({
  angle: studioAngleSchema.default('flash'),
  eventId: z.uuid().nullable().optional(),
  templateId: z.uuid().nullable().optional(),
  notes: z.string().trim().max(1000).default(''),
});
export type StudioIdeaProduceInput = z.infer<typeof studioIdeaProduceInput>;

export const studioVideoStatusInput = z.object({
  editorialStatus: studioEditorialStatusSchema,
  revision: z.number().int().min(0),
});
export type StudioVideoStatusInput = z.infer<typeof studioVideoStatusInput>;

export const studioVideoRevisionInput = z.object({
  editRequest: z
    .string()
    .trim()
    .min(2, '请描述你的修改意见（至少 2 个字符）')
    .max(2000, '修改意见不能超过 2000 个字符'),
  scene: z
    .enum(['all', 'opening', 'fact', 'explainer', 'ending'])
    .default('all'),
  baseRevisionId: z.uuid().optional(),
  mediaUrl: webUrl.nullable().optional(),
});
export type StudioVideoRevisionInput = z.infer<typeof studioVideoRevisionInput>;

export const studioPublicationInput = z.object({
  videoRevisionId: z.uuid('请选择关联的视频版本'),
  platform: z
    .string()
    .trim()
    .min(1, '请填写发布平台')
    .max(60, '平台名称不能超过 60 个字符'),
  account: z
    .string()
    .trim()
    .min(1, '请填写发布账号')
    .max(120, '账号名称不能超过 120 个字符'),
  url: z
    .url({ error: '请输入有效的 HTTPS 发布链接' })
    .refine(
      (value) => new URL(value).protocol === 'https:',
      '发布链接必须使用 HTTPS 协议',
    ),
  publishedAt: z.iso.datetime({ error: '请选择有效的发布时间' }),
  windowHours: z.number().int().min(1).max(720).default(24),
  views: z.number().int().min(0, '播放量不能为负数'),
  follows: z.number().int().min(0, '新增关注不能为负数').nullable(),
});
export type StudioPublicationInput = z.infer<typeof studioPublicationInput>;

export interface StudioRuleVersion {
  id: string;
  product: string;
  version: number;
  weights: StudioRuleWeights;
  categories: StudioCategory[];
  timezone: string;
  dailyHour: number;
  dailyMinute: number;
  dailyTopN: number;
  burstEnabled: boolean;
  burstIntervalHours: number;
  burstMaxPerWindow: number;
  burstMinDelta: number;
  burstBaselineFloor: number;
  autoIngestToLibrary: boolean;
  dailyBudgetCents: number;
  minTemplateSamples: number;
  effectiveAt: string;
  createdBy: string | null;
  createdAt: string;
}

export interface StudioRankedEvent {
  eventId: string;
  title: string;
  category: StudioCategory;
  region: string;
  verified: boolean;
  sourceCount: number;
  compositeScore: number | null;
  burstScore: number | null;
  coverageLabel: string;
  eligible: boolean;
  skipReason: string | null;
}

export interface StudioRulePreview {
  previewId: string;
  inputHash: string;
  expiresAt: string;
  currentVersion: number | null;
  currentRanking: StudioRankedEvent[];
  draftRanking: StudioRankedEvent[];
  estimatedDailyVideos: number;
  coverageNote: string;
}

export interface StudioTemplatePerformance {
  versionId: string;
  version: number;
  platform: string;
  account: string;
  windowHours: number;
  sampleCount: number;
  medianViews: number | null;
  followsPerThousand: number | null;
  smallSample: boolean;
}

export interface StudioTemplateVersion {
  id: string;
  templateId: string;
  version: number;
  hook: string;
  sequence: string;
  categories: StudioCategory[];
  variables: string[];
  durationSec: number;
  source: string;
  canvasBinding: string;
  canvasVerified: boolean;
  createdBy: string | null;
  createdAt: string;
}

export interface StudioTemplate {
  id: string;
  product: string;
  name: string;
  status: StudioTemplateStatus;
  autoAdopt: boolean;
  currentVersionId: string;
  currentVersion: StudioTemplateVersion;
  versions: StudioTemplateVersion[];
  performance: StudioTemplatePerformance[];
  totalSamples: number;
  medianViews: number | null;
  followsPerThousand: number | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudioIdea {
  id: string;
  product: string;
  title: string;
  sourceType: StudioIdeaSourceType;
  platform: string;
  referenceUrl: string | null;
  notes: string;
  hook: string;
  structure: string;
  views: number | null;
  growthRate: string | null;
  capturedAt: string | null;
  saved: boolean;
  promotedTemplateId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudioPublication {
  id: string;
  videoId: string;
  videoRevisionId: string;
  templateVersionId: string | null;
  platform: string;
  account: string;
  url: string;
  publishedAt: string;
  windowHours: number;
  views: number;
  follows: number | null;
  followsPerThousand: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudioVideoRevision {
  id: string;
  videoId: string;
  parentId: string | null;
  jobId: string | null;
  version: number;
  mediaUrl: string | null;
  coverUrl: string | null;
  durationSec: number | null;
  script: string;
  segments: StudioSegment[];
  editRequest: string | null;
  editScene: string | null;
  providerTaskId: string | null;
  renderStatus: StudioProductionState;
  error: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface StudioVideo {
  id: string;
  product: string;
  jobId: string | null;
  eventId: string | null;
  eventTitle: string | null;
  factVersion: number;
  ruleVersionId: string | null;
  ruleVersionNumber: number | null;
  templateId: string | null;
  templateName: string | null;
  templateVersionId: string | null;
  templateVersionNumber: number | null;
  origin: StudioOrigin;
  angle: StudioAngle;
  title: string;
  editorialStatus: StudioEditorialStatus;
  productionState: StudioProductionState;
  factStale: boolean;
  selectionReason: string;
  sources: StudioEventSource[];
  qcReport: StudioQcReport | null;
  currentRevisionId: string | null;
  currentRevision: StudioVideoRevision | null;
  revisions: StudioVideoRevision[];
  publications: StudioPublication[];
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudioProductionJob {
  id: string;
  product: string;
  idempotencyKey: string;
  origin: StudioOrigin;
  windowKey: string;
  eventId: string | null;
  eventTitle: string | null;
  factVersion: number;
  ruleVersionId: string | null;
  templateVersionId: string | null;
  angle: StudioAngle;
  providerTaskId: string | null;
  productionState: StudioProductionState;
  qcReport: StudioQcReport | null;
  estimatedCostCents: number;
  reservedCostCents: number;
  actualCostCents: number | null;
  error: string | null;
  attempts: number;
  videoId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudioSummary {
  product: string | null;
  providerConfigured: boolean;
  storageConfigured: boolean;
  inFlightJobs: number;
  failedJobs: number;
  unprocessedVideos: number;
  shortlistedVideos: number;
  usedVideos: number;
  dailyBudgetCents: number;
  reservedTodayCents: number;
  settledTodayCents: number;
  currentRuleVersion: number | null;
  nextScheduleLabel: string;
}

export interface StudioEventItem {
  id: string;
  product: string;
  title: string;
  region: string;
  category: StudioCategory;
  summary: string;
  factVersion: number;
  verified: boolean;
  sources: StudioEventSource[];
  intelligenceId: string | null;
  observationCount: number;
  capturedAt: string;
  updatedAt: string;
}

export interface StudioObservationItem {
  id: string;
  source: string;
  metric: string;
  value: number | null;
  windowKey: string;
  capturedAt: string;
}

// Pure domain helpers (shared across API, Worker, Web, and tests)

export function computeFollowsPerThousand(
  views: number,
  follows: number | null,
): number | null {
  if (follows === null || !Number.isFinite(views) || views <= 0) return null;
  return Math.round((follows / views) * 1000 * 100) / 100;
}

export function computeMedian(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 100) / 100
    : sorted[mid]!;
}

export function computeCompositeScore(
  normalizedMetrics: Partial<Record<keyof StudioRuleWeights, number | null>>,
  weights: StudioRuleWeights,
): { score: number | null; observedMetrics: number } {
  const keys: (keyof StudioRuleWeights)[] = [
    'search',
    'media',
    'social',
    'spread',
  ];
  let weightedSum = 0;
  let weightTotal = 0;
  let observedMetrics = 0;
  for (const key of keys) {
    const value = normalizedMetrics[key];
    const weight = weights[key];
    if (value !== null && value !== undefined && Number.isFinite(value)) {
      observedMetrics += 1;
      if (weight > 0) {
        weightedSum += Math.max(0, Math.min(100, value)) * weight;
        weightTotal += weight;
      }
    }
  }
  if (observedMetrics === 0 || weightTotal === 0) {
    return { score: null, observedMetrics };
  }
  return {
    score: Math.round((weightedSum / weightTotal) * 100) / 100,
    observedMetrics,
  };
}

export function computeBurstScore(input: {
  previousValue: number | null;
  currentValue: number | null;
  hoursElapsed: number;
  newSourcesCount: number;
  minDelta: number;
  baselineFloor: number;
}): { score: number | null; eligible: boolean; reason: string | null } {
  if (
    input.previousValue === null ||
    input.currentValue === null ||
    input.hoursElapsed <= 0
  ) {
    return {
      score: null,
      eligible: false,
      reason: '缺少至少两次同口径观测，无法判定飙升',
    };
  }
  const delta = input.currentValue - input.previousValue;
  if (delta < input.minDelta) {
    return {
      score: null,
      eligible: false,
      reason: `新增量 ${delta} 低于最小阈值 ${input.minDelta}`,
    };
  }
  const velocity = Math.min(100, (delta / input.hoursElapsed / 10) * 10);
  const baseline = Math.max(input.baselineFloor, input.previousValue);
  const relativeGrowth = Math.min(100, (delta / baseline) * 50);
  const sourceExpansion = Math.min(100, input.newSourcesCount * 25);
  const score =
    Math.round(
      (velocity * 0.5 + relativeGrowth * 0.3 + sourceExpansion * 0.2) * 100,
    ) / 100;
  return { score, eligible: true, reason: null };
}

export function validateTemplateTransition(options: {
  status: StudioTemplateStatus;
  autoAdopt: boolean;
  ownSamples: number;
  minSamples: number;
}): { ok: true } | { ok: false; message: string } {
  if (
    (options.status === 'candidate' || options.status === 'disabled') &&
    options.autoAdopt
  ) {
    return {
      ok: false,
      message: '候选或停用状态的模板不允许开启自动采用',
    };
  }
  if (
    options.status === 'preferred' &&
    options.ownSamples < options.minSamples
  ) {
    return {
      ok: false,
      message: `设为“优先复用”至少需要 ${options.minSamples} 条自有发布样本（当前 ${options.ownSamples} 条）`,
    };
  }
  return { ok: true };
}

export function defaultStudioRuleValues(product: string): StudioRuleDraftInput {
  return {
    product,
    weights: { search: 35, media: 25, social: 25, spread: 15 },
    categories: ['ai_tools', 'tech_business', 'creator_economy'],
    timezone: 'America/New_York',
    dailyHour: 9,
    dailyMinute: 0,
    dailyTopN: 5,
    burstEnabled: true,
    burstIntervalHours: 3,
    burstMaxPerWindow: 1,
    burstMinDelta: 100,
    burstBaselineFloor: 50,
    autoIngestToLibrary: true,
    dailyBudgetCents: 0,
    minTemplateSamples: 5,
  };
}

export const studioMediaLink = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .max(4096)
  .refine((value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && !url.hostname.endsWith('.local');
    } catch {
      return false;
    }
  }, '请使用公开、无需登录的 HTTPS 直链');
export const manualVideoInput = z.strictObject({
  product: productId,
  title: z.string().trim().min(1).max(100),
  mediaUrl: studioMediaLink,
  coverUrl: studioMediaLink.optional(),
  durationSec: z.number().int().positive().max(86400).optional(),
});
export type ManualVideoInput = z.infer<typeof manualVideoInput>;
export const socialPlatform = z.enum([
  'INSTAGRAM',
  'FACEBOOK',
  'TIKTOK',
  'YOUTUBE',
]);
export type SocialPlatform = z.infer<typeof socialPlatform>;
export const socialLabels = {
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  TIKTOK: 'TikTok',
  YOUTUBE: 'YouTube',
};
export const socialTarget = z.strictObject({
  platform: socialPlatform,
  account: z.string().regex(/^[a-f0-9]{64}$/),
});
export const socialPublish = z
  .strictObject({
    product: productId,
    videoId: z.uuid(),
    revisionId: z.uuid(),
    title: z.string().trim().max(100).default(''),
    caption: z.string().trim().max(2000),
    captions: z
      .partialRecord(socialPlatform, z.string().trim().max(2000))
      .optional(),
    coverUrl: studioMediaLink.optional(),
    targets: z
      .array(socialTarget)
      .min(1)
      .max(100)
      .refine(
        (a) =>
          new Set(a.map((t) => `${t.platform}:${t.account}`)).size === a.length,
      ),
    scheduledAt: z.iso.datetime().nullable(),
    synthetic: z.boolean(),
    youtubePrivacy: z.enum(['PUBLIC', 'UNLISTED', 'PRIVATE']),
    youtubeType: z.enum(['SHORT', 'VIDEO']),
    tiktokPrivacy: z
      .enum([
        'SELF_ONLY',
        'PUBLIC_TO_EVERYONE',
        'MUTUAL_FOLLOW_FRIENDS',
        'FOLLOWER_OF_CREATOR',
      ])
      .nullable(),
  })
  .superRefine((v, ctx) => {
    for (const { platform } of v.targets) {
      if (platform === 'YOUTUBE') {
        if (!v.title)
          ctx.addIssue({
            code: 'custom',
            path: ['title'],
            message: '请填写 YouTube 标题',
          });
      } else if (!v.captions?.[platform] && !v.caption) {
        ctx.addIssue({
          code: 'custom',
          path: ['caption'],
          message: `请填写通用文案或 ${socialLabels[platform]} 文案`,
        });
      }
    }
  })
  .refine(
    (v) =>
      !v.targets.some((t) => t.platform === 'TIKTOK') ||
      v.tiktokPrivacy !== null,
    '请选择 TikTok 可见范围',
  );
export type SocialPublish = z.infer<typeof socialPublish>;
export type SocialAccount = z.infer<typeof socialTarget> & { name: string };
export type SocialSlot = {
  id: string;
  platform: SocialPlatform | null;
  linked: SocialAccount | null;
  blocked: boolean;
  pending: boolean;
  assigned: boolean;
};
export interface SocialJob {
  version: number;
  mediaUrl: string | null;
  coverUrl: string | null;
  caption: string;
  id: string;
  videoId: string;
  platform: SocialPlatform;
  name: string;
  scheduledAt: string;
  status: string;
  error: string | null;
  url: string | null;
  title: string;
}
