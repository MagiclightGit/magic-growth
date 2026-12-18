import type { RemixReference } from './video-remix.js';
import { z } from 'zod';
import { productId } from './products.js';
import type { StudioQcReport } from './studio.js';

export const magicLightRegionSchema = z.enum(['en', 'cn']);
export type MagicLightRegion = z.infer<typeof magicLightRegionSchema>;

export const magicLightConnectionInput = z.object({
  baseUrl: z
    .string()
    .trim()
    .url('请输入有效的 MagicLight API 地址（例如 https://magiclight.ai）')
    .refine((value) => {
      try {
        const parsed = new URL(value);
        return (
          parsed.protocol === 'https:' ||
          parsed.hostname === 'localhost' ||
          parsed.hostname === '127.0.0.1'
        );
      } catch {
        return false;
      }
    }, 'API 地址须使用 HTTPS（本地开发允许 localhost）'),
  region: magicLightRegionSchema.default('en'),
  cdnHost: z.string().trim().url('CDN 地址格式无效').optional(),
  refreshToken: z
    .string()
    .trim()
    .min(10, '请粘贴完整的 refreshToken')
    .max(8192, 'refreshToken 过长')
    .refine((value) => !value.includes('\0'), 'refreshToken 含无效字符'),
});
export type MagicLightConnectionInput = z.infer<
  typeof magicLightConnectionInput
>;

export type MagicLightModelOption = {
  id: string;
  label: string;
  durations: number[];
  ratios: string[];
  resolutions: string[];
  creditsByDuration?: Record<string, number>;
};

export type MagicLightCloneConfig = {
  creditCost: number;
  maxDurationSec: number;
  maxProductImages: number;
  languages: string[];
  ratios: string[];
  resolution: string;
  models: MagicLightModelOption[];
};

export type MagicLightConnectionStatus = {
  configured: boolean;
  status: 'connected' | 'failed' | 'unconfigured';
  baseUrl: string | null;
  region: MagicLightRegion;
  cdnHost: string | null;
  accountUserId: string | null;
  accountName: string | null;
  accountEmail: string | null;
  isVip: boolean;
  creditBalance: number | null;
  error: string | null;
  checkedAt: string | null;
  cloneConfig?: MagicLightCloneConfig | null;
};

export const studioCloneProductImageSchema = z.object({
  index: z.number().int().min(1).max(9),
  url: z.string().trim().url('商品图片地址无效').max(500),
  name: z.string().trim().max(200).default(''),
});
export type StudioCloneProductImage = z.infer<
  typeof studioCloneProductImageSchema
>;

export const studioCloneOverviewSchema = z.object({
  title: z.string().trim().min(1, '请填写视频标题').max(120),
  durationSec: z.number().positive().max(300),
  aspectRatio: z.string().trim().min(1).max(16),
  originalSummary: z.string().trim().min(1, '请填写原片摘要').max(2000),
  adaptationPlan: z.string().trim().min(1, '请填写复刻方案').max(2000),
  visualStyle: z.string().trim().max(500).optional(),
  music: z.string().trim().max(500).optional(),
  originalLanguage: z.string().trim().max(16).optional(),
  targetLanguage: z.string().trim().max(16).optional(),
});
export type StudioCloneOverview = z.infer<typeof studioCloneOverviewSchema>;

export const studioCloneAssetSchema = z.object({
  key: z.string().trim().min(1).max(64),
  type: z.enum(['product', 'person', 'other', 'custom']),
  label: z.string().trim().min(1).max(120),
  status: z.enum(['provided', 'placeholder']),
  providedImageIndex: z.number().int().min(1).max(9).nullable(),
  shows: z.string().max(500).nullable().optional(),
  description: z.string().trim().min(1).max(2000),
  whyNeeded: z.string().max(500).nullable().optional(),
  suggestion: z.string().max(500).nullable().optional(),
  usedInShots: z.array(z.number().int().positive()),
  group: z.enum(['product', 'person', 'other']).optional(),
});
export type StudioCloneAsset = z.infer<typeof studioCloneAssetSchema>;

export const studioCloneShotSchema = z.object({
  index: z.number().int().positive(),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
  shotType: z.string().max(120).optional(),
  originalDescription: z.string().max(2000).optional(),
  description: z.string().trim().min(1).max(2000),
  prompt: z.string().trim().min(1).max(4000),
  assets: z.array(z.string()).default([]),
  voiceover: z.object({
    text: z.string().max(2000).default(''),
    wordLimit: z.number().int().positive().optional(),
  }),
  onScreenText: z
    .array(
      z.object({
        original: z.string().max(500),
        adapted: z.string().max(500),
      }),
    )
    .optional(),
  sound: z.string().max(500).optional(),
  coverageNote: z.string().max(1000).optional(),
  promptOverride: z.string().max(4000).optional(),
});
export type StudioCloneShot = z.infer<typeof studioCloneShotSchema>;

export const studioCloneResultSchema = z.object({
  overview: studioCloneOverviewSchema,
  assets: z.array(studioCloneAssetSchema),
  shots: z.array(studioCloneShotSchema).min(1, '至少需要 1 个分镜镜头'),
  requirementNotes: z.string().max(2000).optional(),
});
export type StudioCloneResult = z.infer<typeof studioCloneResultSchema>;

export const studioCloneLanguages = [
  'en',
  'zh',
  'es',
  'ja',
  'ko',
  'de',
  'fr',
  'pt',
  'it',
  'id',
  'th',
  'vi',
  'ar',
  'tr',
] as const;

export const studioCloneCreateInput = z
  .object({
    product: productId,
    sourceVideoUrl: z
      .string()
      .trim()
      .url('请先上传爆款视频或提供有效的 MagicLight CDN 视频链接')
      .max(500),
    trimStartSec: z.coerce.number().min(0).default(0),
    trimEndSec: z.coerce.number().positive().max(60, '单次复刻分析最长 60 秒'),
    durationSec: z.coerce.number().positive().max(600).optional(),
    width: z.coerce.number().int().min(1).max(10000).optional(),
    height: z.coerce.number().int().min(1).max(10000).optional(),
    language: z.enum(studioCloneLanguages).default('en'),
    productName: z.string().trim().max(120).default(''),
    sellingPoints: z
      .array(z.string().trim().min(1).max(120))
      .max(10)
      .default([]),
    requirements: z.string().trim().max(1000).default(''),
    productImages: z.array(studioCloneProductImageSchema).max(9).default([]),
  })
  .refine((v) => v.trimEndSec > v.trimStartSec, {
    message: '结束时间须晚于开始时间',
    path: ['trimEndSec'],
  })
  .refine((v) => v.trimEndSec - v.trimStartSec <= 60.05, {
    message: '截取分析片段不能超过 60 秒',
    path: ['trimEndSec'],
  });
export type StudioCloneCreateInput = z.infer<typeof studioCloneCreateInput>;

export const studioCloneUpdateScriptInput = z.object({
  result: studioCloneResultSchema,
  productImages: z.array(studioCloneProductImageSchema).max(9).default([]),
});
export type StudioCloneUpdateScriptInput = z.infer<
  typeof studioCloneUpdateScriptInput
>;

export const studioCloneGenerateInput = z.object({
  model: z
    .enum(['seedance2_5', 'seedance2_0', 'seedance2_0mini', 'seedance2_0fast'])
    .default('seedance2_0fast'),
  ratio: z.enum(['9:16', '16:9']).default('9:16'),
  resolution: z.enum(['720']).default('720'),
  durationSec: z.coerce.number().int().min(4).max(30).default(10),
});
export type StudioCloneGenerateInput = z.infer<typeof studioCloneGenerateInput>;

export type StudioCloneRunStatus = 'parsing' | 'ready' | 'failed';
export const selectCloneRevisionInput = z.strictObject({
  revisionId: z.uuid(),
  currentRevisionId: z.uuid(),
  revision: z.number().int().nonnegative(),
});
export type SelectCloneRevisionInput = z.infer<typeof selectCloneRevisionInput>;
export type StudioCloneGenerationStatus =
  'idle' | 'queued' | 'ready' | 'failed';

export type StudioCloneRun = {
  id: string;
  product: string;
  remoteTaskId: string;
  title: string;
  sourceVideoUrl: string;
  remixReferences: RemixReference[];
  trimStartSec: number;
  trimEndSec: number;
  durationSec: number | null;
  language: string;
  productName: string;
  sellingPoints: string[];
  requirements: string;
  productImages: StudioCloneProductImage[];
  runStatus: StudioCloneRunStatus;
  stage: string | null;
  analysisResult: StudioCloneResult | null;
  errorMessage: string;
  generationStatus: StudioCloneGenerationStatus;
  generationTaskId: string | null;
  generationModel: string;
  generationRatio: string;
  generationResolution: string;
  generationDurationSec: number | null;
  outputVideoUrl: string | null;
  generationErrorMessage: string;
  qcReport: StudioQcReport | null;
  videoId: string | null;
  promotedTemplateId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};
