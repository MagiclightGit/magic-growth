import { z } from 'zod';
import { productId } from './products.js';
import {
  categorySchema,
  marketSchema,
  verticalSchema,
  webUrl,
} from './workflow.js';

export const feedSourceInput = z.object({
  name: z.string().trim().min(2).max(120),
  url: webUrl.max(2048).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.port;
  }, '请输入不含凭据的公开订阅地址'),
  product: productId,
  market: marketSchema,
  vertical: verticalSchema,
  category: categorySchema,
  intervalHours: z.coerce.number().int().min(6).max(168),
  permissionNote: z.string().trim().min(5).max(500),
});
export type FeedSourceInput = z.infer<typeof feedSourceInput>;
export type CollectionRunStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export interface CollectionRun {
  id: string;
  sourceId: string;
  status: CollectionRunStatus;
  attempts: number;
  discovered: number | null;
  added: number | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  trends?: TrendsSnapshot | null;
}
export interface FeedSource extends FeedSourceInput {
  id: string;
  enabled: boolean;
  revision: number;
  trendsKeyword?: string | null;
  lastSuccessAt: string | null;
  latest: CollectionRun | null;
}

export const trendsSourceInput = z.object({
  product: productId,
  keyword: z.string().trim().min(2).max(120),
  market: z.enum(['US', 'UK']),
  vertical: verticalSchema,
});
export type TrendsSourceInput = z.infer<typeof trendsSourceInput>;
export const trendsSourceRevision = z.object({
  revision: z.number().int().min(0),
});
export const trendsSourceUpdate = trendsSourceInput
  .omit({ product: true })
  .extend(trendsSourceRevision.shape);
export type TrendsSourceUpdate = z.infer<typeof trendsSourceUpdate>;

export function isLegacyTrendsRun(
  run: Pick<CollectionRun, 'status' | 'trends'>,
) {
  return (
    run.status === 'succeeded' && Boolean(run.trends && !run.trends.periods)
  );
}
export const trendPeriods = ['7d', '90d', '12m', '5y'] as const;
export type TrendPeriod = (typeof trendPeriods)[number];
export const trendPeriodLabels = {
  '7d': '近 7 天',
  '90d': '近 90 天',
  '12m': '近 12 个月',
  '5y': '近 5 年',
} as const;

const findingText = z.string().trim().min(5).max(500);
const finding = z.object({
  conclusion: findingText,
  evidenceIds: z.array(z.number().int().positive()).min(1).max(3),
});
export const trendOpportunityOutput = z.object({
  opportunities: z
    .array(
      z.object({
        query: z.string().trim().min(2).max(200),
        audience: findingText,
        intent: finding.extend({
          type: z.enum(['information', 'tool', 'comparison', 'purchase']),
        }),
        gap: finding,
        payment: finding.extend({ uncertainty: findingText }),
        test: z.object({ action: findingText, successMetric: findingText }),
        priority: z.object({
          demand: z.number().int().min(1).max(5),
          gap: z.number().int().min(1).max(5),
          payment: z.number().int().min(1).max(5),
        }),
      }),
    )
    .max(5),
  coverageNote: findingText,
});
export const trendOpportunityAnalysis = trendOpportunityOutput.extend({
  version: z.literal(1),
  evidence: z
    .array(z.object({ url: webUrl, title: z.string().max(250) }))
    .max(30),
});
export type TrendOpportunityAnalysis = z.infer<typeof trendOpportunityAnalysis>;
export type TrendOpportunity =
  TrendOpportunityAnalysis['opportunities'][number];
export function trendOpportunityScore(opportunity: TrendOpportunity) {
  const { demand, gap, payment } = opportunity.priority;
  return demand + gap + payment;
}
export function trendKeywordKey(keyword: string) {
  return keyword.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface TrendSeries {
  points: { timestamp: string; value: number | null }[];
  rising: { query: string; label: string }[];
}
export interface TrendsSnapshot extends TrendSeries {
  periods?: Record<
    TrendPeriod,
    { url: string } & (
      | { status: 'succeeded'; data: TrendSeries }
      | { status: 'failed'; reason: string }
    )
  >;
  analysis?:
    | { status: 'running' }
    | { status: 'failed'; reason: string }
    | { status: 'succeeded'; result: TrendOpportunityAnalysis; model: string };
  publication?: {
    day: string;
    entries: { query: string; candidateId: string; rank: number }[];
  };
}
export interface TrendRecommendation {
  opportunity: TrendOpportunity;
  evidence: TrendOpportunityAnalysis['evidence'];
  candidateId: string | null;
  status: string | null;
  rank: number;
  market: string;
  seed: string;
  trendUrl: string;
  signal: string;
}

export interface TrendBatch {
  day: string;
  analyzed: boolean;
  published: boolean;
  finalizing: boolean;
  progress: {
    queued: number;
    collecting: number;
    analyzing: number;
    failed: number;
  };
  recommendations: TrendRecommendation[];
}

export function trendBatchWindow(now = new Date()) {
  const offset = 8 * 3_600_000;
  const dayMs = 86_400_000;
  const end = new Date(
    Math.floor((now.getTime() + offset) / dayMs) * dayMs - offset,
  );
  const start = new Date(end.getTime() - dayMs);
  return {
    start,
    end,
    day: new Date(start.getTime() + offset).toISOString().slice(0, 10),
  };
}
