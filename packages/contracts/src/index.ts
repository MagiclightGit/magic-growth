import { productId } from './products.js';
import { z } from 'zod';
export const roleSchema = z.enum(['admin', 'operator', 'viewer']);
export type Role = z.infer<typeof roleSchema>;
export const intelligenceInput = z.object({
  title: z
    .string()
    .trim()
    .min(2, '标题至少需要 2 个字符')
    .max(200, '标题不能超过 200 个字符'),
  summary: z
    .string()
    .trim()
    .min(5, '摘要至少需要 5 个字符')
    .max(12000, '摘要不能超过 12000 个字符'),
  sourceUrl: z
    .url({ error: '请输入有效的 http(s) 网址' })
    .refine(
      (url) => ['https:', 'http:'].includes(new URL(url).protocol),
      '仅支持 HTTP(S) 来源',
    ),
  category: z.enum(['industry', 'competitor', 'merchant', 'content']),
  product: productId,
  market: z.enum(['US', 'UK', 'EU', 'Global']),
});
export const intelligenceStatus = z.enum(['pending', 'verified', 'irrelevant']);
export type IntelligenceInput = z.infer<typeof intelligenceInput>;
export const researchInput = z.object({
  product: productId,
  goal: z
    .string()
    .trim()
    .min(10, '研究目标至少需要 10 个字符')
    .max(2000, '研究目标不能超过 2000 个字符'),
});
export const MEMBER_PASSWORD_MIN_LENGTH = 9;
export const memberInput = z.object({
  name: z.string().trim().min(1, '请填写成员姓名').max(80),
  email: z.email({ error: '请填写有效的邮箱地址' }),
  password: z
    .string()
    .min(
      MEMBER_PASSWORD_MIN_LENGTH,
      `密码至少需要 ${MEMBER_PASSWORD_MIN_LENGTH} 个字符`,
    )
    .max(128),
  role: roleSchema,
  productIds: z.array(productId).max(100).default([]),
});
export const RESEARCH_QUEUE = 'guangmo-research';
export const runStatus = z.enum(['queued', 'running', 'succeeded', 'failed']);
export type RunStatus = z.infer<typeof runStatus>;
export type ResearchEvidenceStatus =
  'verified' | 'partial' | 'unverified' | 'none';
export const categoryLabels = {
  industry: '行业动态',
  competitor: '竞品变化',
  merchant: '商户信号',
  content: '内容机会',
} as const;
export interface IntelligenceItem extends IntelligenceInput {
  scoring?: import('./scoring.js').OpportunityScore | null;
  id: string;
  status: z.infer<typeof intelligenceStatus>;
  firstCollectedAt?: string;
  approvedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}
export interface ResearchRun {
  product: string | null;
  id: string;
  goal: string;
  status: RunStatus;
  result: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  extractionStatus?: RunStatus | null;
  extractionOutcome?: import('./workflow.js').ExtractionOutcome | null;
  extractionErrorCategory?:
    import('./workflow.js').ExtractionErrorCategory | null;
  extractionError?: string | null;
  validSourceCount?: number;
  unavailableSourceCount?: number;
  candidateCount?: number;
  evidenceStatus?: ResearchEvidenceStatus;
}
export interface ResearchRunPresentation {
  label: string;
  variant: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  needsAttention: boolean;
  detail: string;
}

export function detectReportUnverified(report?: string | null) {
  if (!report) return false;
  return /无法完成核对|核对未完成|未取得正文|未能核对|You need to enable JavaScript|enable JavaScript to run this app/i.test(
    report,
  );
}

export function summarizeResearchRun(
  run: Pick<
    ResearchRun,
    | 'status'
    | 'result'
    | 'extractionStatus'
    | 'extractionOutcome'
    | 'validSourceCount'
    | 'unavailableSourceCount'
    | 'candidateCount'
    | 'evidenceStatus'
  >,
): ResearchRunPresentation {
  if (run.status === 'queued') {
    return {
      label: '排队中',
      variant: 'neutral',
      needsAttention: false,
      detail: '等待后台开始执行研究',
    };
  }
  if (run.status === 'running') {
    return {
      label: '研究中',
      variant: 'info',
      needsAttention: false,
      detail: '正在检索来源并生成报告',
    };
  }
  if (run.status === 'failed') {
    return {
      label: '研究失败',
      variant: 'danger',
      needsAttention: true,
      detail: '研究任务中断，未能完成报告生成',
    };
  }
  const validSources = run.validSourceCount ?? 0;
  const unavailableSources = run.unavailableSourceCount ?? 0;
  const candidates = run.candidateCount ?? 0;
  const unverified =
    run.evidenceStatus === 'unverified' ||
    run.extractionOutcome === 'empty_no_body' ||
    (validSources === 0 &&
      (unavailableSources > 0 || detectReportUnverified(run.result)));
  const partialEvidence = run.evidenceStatus === 'partial';
  const extractionFailed = run.extractionStatus === 'failed';
  const extractionRunning =
    run.extractionStatus === 'queued' || run.extractionStatus === 'running';

  if (unverified && extractionFailed) {
    return {
      label: '部分完成 · 核对未完成 · 整理失败',
      variant: 'danger',
      needsAttention: true,
      detail: '未取得有效网页正文，且情报整理失败，需要补充来源或人工处理',
    };
  }
  if (extractionFailed) {
    return {
      label: '部分完成 · 整理失败',
      variant: 'danger',
      needsAttention: true,
      detail: `报告已生成（${validSources} 个有效来源），但自动整理失败，请查看失败原因`,
    };
  }
  if (unverified) {
    return {
      label: '报告已生成 · 核对未完成',
      variant: 'warning',
      needsAttention: true,
      detail:
        unavailableSources > 0
          ? `${unavailableSources} 个目标网页未取得有效正文，建议补充来源或手工补录`
          : '报告提示未能完成核对，缺少可核验正文来源',
    };
  }
  if (extractionRunning) {
    return {
      label: '报告已生成 · 整理中',
      variant: 'info',
      needsAttention: false,
      detail: `已取得 ${validSources} 个有效来源，正在提炼候选情报`,
    };
  }
  if (partialEvidence) {
    return {
      label: '部分完成 · 部分来源未读出',
      variant: 'warning',
      needsAttention: true,
      detail: `${validSources} 个有效来源 · ${unavailableSources} 个来源未取得正文 · ${candidates} 条候选`,
    };
  }
  if (run.extractionOutcome === 'empty_no_facts') {
    return {
      label: '已完成 · 无可提炼情报',
      variant: 'neutral',
      needsAttention: false,
      detail: `${validSources} 个有效来源 · 报告无可提炼的新事实（0 条候选）`,
    };
  }
  if (run.extractionStatus === 'succeeded') {
    return {
      label: '已完成',
      variant: 'success',
      needsAttention: false,
      detail: `${validSources} 个有效来源 · ${candidates} 条候选`,
    };
  }
  return {
    label: '报告已生成 · 待整理',
    variant: 'info',
    needsAttention: false,
    detail:
      validSources > 0
        ? `${validSources} 个有效来源，尚未触发情报整理`
        : '报告已生成，尚未整理候选情报',
  };
}

export interface Overview {
  total: number;
  pending: number;
  verified: number;
  runs: number;
  recentItems: IntelligenceItem[];
  recentRuns: ResearchRun[];
}
export interface IntegrationStatus {
  agentConfigured: boolean;
  queueAvailable: boolean;
}
export function redisConnection(url: string) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    username: parsed.username || undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number(parsed.pathname.slice(1) || 0),
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
export function canWrite(role: string) {
  return role === 'admin' || role === 'operator';
}
export function canonicalizeUrl(raw: string) {
  const url = new URL(raw);
  url.hash = '';
  for (const key of [...url.searchParams.keys()])
    if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.toString();
}

export const scheduleInput = researchInput.extend({
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, '无效时区，请填写标准 IANA 时区（如 Asia/Shanghai）'),
});
export interface ResearchSchedule {
  product: string | null;
  id: string;
  createdBy: string;
  goal: string;
  hour: number;
  minute: number;
  timezone: string;
  enabled: boolean;
}

export interface ResearchEventData {
  kind: 'search' | 'source' | 'status' | 'source_unavailable';
  url?: string;
  title?: string;
  reason?: string;
  method?: 'static' | 'rendered' | 'search';
}
export interface ResearchEvent {
  id: string;
  message: string;
  data: ResearchEventData | null;
  createdAt: string;
}
export interface ResearchDetail extends ResearchRun {
  events: ResearchEvent[];
}

export * from './validation.js';
export * from './workflow.js';
export * from './scoring.js';
export * from './intelligence-list.js';

export * from './products.js';
export * from './market-watch.js';
export * from './competitor-research.js';

export * from './research-conversations.js';
export * from './collection.js';
export * from './briefs.js';
export * from './outreach.js';
export * from './outreach-schedule.js';
export * from './studio.js';
export * from './studio-clone.js';
export * from './video-remix.js';
export * from './feedback.js';
export * from './tiktok-import.js';
export * from './outreach-intent.js';
