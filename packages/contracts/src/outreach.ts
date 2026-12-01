import { z } from 'zod';

export function normalizeCreatorLink(raw: string) {
  try {
    const url = new URL(raw);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      !url.hostname.includes('.') ||
      /\s/.test(raw) ||
      [...raw].some((char) => char.charCodeAt(0) < 32)
    )
      return null;
    url.hash = '';
    url.hostname = url.hostname.replace(/\.$/, '');
    if (!url.port) url.protocol = 'https:';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.*|fbclid|gclid|igsh|si)$/i.test(key))
        url.searchParams.delete(key);
    }
    url.searchParams.sort();
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.href.length <= 2000 ? url.href : null;
  } catch {
    return null;
  }
}

export const outreachEmail = z
  .email({ error: '邮箱格式无效' })
  .max(254)
  .transform((value) => value.toLowerCase());
export const creatorInput = z.object({
  link: z
    .string()
    .trim()
    .max(2000, '创作者链接最多 2000 字符')
    .refine(
      (value) => normalizeCreatorLink(value) !== null,
      '创作者链接须为有效的 HTTP 或 HTTPS 网址，且不得包含账号信息',
    ),
  name: z
    .string()
    .trim()
    .max(200, '名称最多 200 字符')
    .refine((value) => !value.includes('\0'), '名称含无效字符')
    .default(''),
  email: z.union([outreachEmail, z.literal('')]).default(''),
});
export const creatorCsv = z.object({
  csv: z
    .string()
    .min(1, '请选择 CSV 文件')
    .max(48000, 'CSV 内容过大')
    .refine(
      (value) => !value.includes('\0'),
      'CSV 包含无效字符，请另存为 UTF-8',
    ),
  filename: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((value) => !value.includes('\0'), '文件名含无效字符'),
});
export const youtubeSearchInput = z.string().trim().min(1).max(160);
export const youtubeImportInput = z.object({
  token: z.string().min(1).max(4096),
});

export type YouTubeSource = {
  channelId: string;
  videoId: string;
  videoTitle: string;
  keyword: string;
  collectedAt: string;
  subscribers: string | null;
};

export type YouTubeCandidate = {
  name: string;
  source: YouTubeSource;
  token: string;
};
export type PublicContactSuggestion = {
  email: string;
  source: string;
  excerpt: string;
};
export type ContactVerification = {
  email: string;
  actorId: string;
  status:
    | 'pending'
    | 'valid'
    | 'invalid'
    | 'accept_all'
    | 'webmail'
    | 'disposable'
    | 'unknown'
    | 'blocked'
    | 'unconfigured'
    | 'failed';
  attempts: number;
  nextCheckAt: string | null;
  checkedAt: string | null;
};

export const discoveryRuleInput = z.object({
  brief: z.string().trim().max(1500).default(''),
  name: z.string().trim().min(1).max(100),
  keyword: youtubeSearchInput,
  minSubscribers: z.number().int().min(0).max(1000000000),
  limit: z.number().int().min(1).max(25),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  timezone: z
    .string()
    .max(100)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value);
      } catch {
        return false;
      }
    }, '无效时区'),
  enabled: z.boolean(),
});
export const discoveryBriefInput = z.string().trim().min(1).max(1500);
export const discoveryProposal = z.object({
  keyword: z.string().trim().min(1).max(160),
  minSubscribers: z.number().int().min(0).max(1000000000).nullable(),
  unresolved: z.array(z.string().max(200)).max(12),
});
export type DiscoveryProposal = z.infer<typeof discoveryProposal>;
export const discoveryRuleUpdate = discoveryRuleInput.extend({
  revision: z.number().int().positive().max(2147483646),
});
export type DiscoveryRuleInput = z.infer<typeof discoveryRuleInput>;
export type DiscoveryRule = DiscoveryRuleInput & {
  id: string;
  revision: number;
};
export type DiscoveryRun = {
  id: string;
  snapshot: DiscoveryRule;
  status: 'queued' | 'completed' | 'failed';
  createdAt: string;
  finishedAt: string | null;
  result: {
    found: number;
    matched: number;
    added: number;
    creatorIds: string[];
  } | null;
  error: string | null;
};
const mailBody = z
  .string()
  .trim()
  .min(1, '请输入正文')
  .max(10000)
  .refine((value) => !value.includes('\0'), '正文含无效字符');

const localSendTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const outreachFollowupPlan = z
  .object({
    first: mailBody,
    second: mailBody,
    timezone: z
      .string()
      .trim()
      .max(80)
      .refine((value) => {
        if (!/^(UTC|[A-Za-z_]+\/[A-Za-z0-9_+\-/]+)$/.test(value)) return false;
        try {
          new Intl.DateTimeFormat('en', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, '请输入有效的 IANA 时区'),
    startsAt: localSendTime,
    endsAt: localSendTime,
    weekdaysOnly: z.boolean(),
  })
  .refine((plan) => plan.startsAt < plan.endsAt, {
    message: '发送窗口的结束时间须晚于开始时间',
    path: ['endsAt'],
  });

export type OutreachFollowupPlan = z.infer<typeof outreachFollowupPlan>;

export const outreachSendInput = z.object({
  confirmed: z.boolean().default(false),
  key: z.uuid(),
  creatorId: z.uuid(),
  recipient: outreachEmail,
  subject: z
    .string()
    .trim()
    .min(1, '请输入主题')
    .max(120)
    .refine(
      (value) => [...value].every((char) => char.charCodeAt(0) >= 32),
      '主题不得包含控制字符',
    ),
  body: mailBody,
  followupPlan: outreachFollowupPlan.optional(),
});
export const outreachFollowupInput = z.object({
  step: z.union([z.literal(1), z.literal(2)]).default(1),
  body: outreachSendInput.shape.body,
  sendAt: z.iso.datetime(),
});

export const cooperationStages = [
  '有意向',
  '人工跟进',
  '谈范围',
  '合同待确认',
  '已达成',
  '暂不合作',
] as const;

const recordText = (maximum: number) =>
  z
    .string()
    .trim()
    .max(maximum)
    .refine((value) => !value.includes('\0'));
const optionalBusinessLink = z.union([creatorInput.shape.link, z.literal('')]);

export const creatorEngagementInput = z.object({
  revision: z.number().int().min(0).max(2147483646),
  contact: z
    .object({
      email: outreachEmail,
      source: creatorInput.shape.link,
      kind: z.enum(['本人', '经纪人', '工作室', '未知']),
    })
    .nullable(),
  draft: z
    .object({
      subject: recordText(120),
      body: recordText(10000),
    })
    .nullable(),
  cooperation: z
    .object({
      stage: z.enum(cooperationStages),
      quote: recordText(100),
      deliverables: recordText(1000),
      usageRights: recordText(1000),
      contract: optionalBusinessLink,
      nextFollowup: z.union([z.iso.date(), z.literal('')]),
      note: recordText(2000),
    })
    .nullable(),
});

export type CreatorEngagement = z.infer<typeof creatorEngagementInput>;

export const replyCategory = z.enum([
  '有意向',
  '询价',
  '需要信息',
  '晚些联系',
  '拒绝',
  '退订',
  '自动回复',
  '不确定',
]);
export type ReplyCategory = z.infer<typeof replyCategory>;

export type OutreachInboxItem = {
  id: string;
  creatorId: string;
  creatorName: string;
  mailbox: string;
  subject: string;
  receivedAt: string;
  excerpt: string;
  category: ReplyCategory | null;
  ownerId: string | null;
  ownerName: string | null;
};
export type OutreachToday = {
  newCreators: number;
  sent: number;
  inbound: number;
  interested: number;
  agreements: number;
  personalDecisions: number;
  failedRuns: number;
};

export type Creator = {
  id: string;
  link: string;
  name: string;
  email: string;
  batchId: string | null;
  createdAt: string;
  youtubeSource?: YouTubeSource | null;
  engagement?: CreatorEngagement | null;
  contactVerification?: ContactVerification | null;
  hasContact?: boolean;
};
export type CsvRow = {
  line: number;
  link: string;
  status: 'valid' | 'created' | 'duplicate' | 'failed';
  reason?: string;
  creatorId?: string;
};
export type CsvBatch = {
  id: string;
  filename: string;
  rows: CsvRow[];
  createdAt: string;
};
export type OutreachStatus =
  'queued' | 'sending' | 'sent' | 'stopped' | 'failed' | 'uncertain';
export type OutreachMessage = {
  id: string;
  creatorId: string;
  parentId: string | null;
  followupStep: 1 | 2;
  automaticFollowups: boolean;
  followupsStoppedAt: string | null;
  mailbox: string;
  recipient: string;
  subject: string;
  body: string;
  status: OutreachStatus;
  error: string | null;
  sendAt: string;
  gmailId: string | null;
  threadId: string | null;
  sentAt: string | null;
  checkedAt: string | null;
};
export type OutreachReply = {
  id: string;
  sender: string;
  body: string;
  receivedAt: string;
};
export type OutreachMailbox = {
  address: string | null;
  status: 'unconfigured' | 'pending' | 'connected' | 'failed';
  paused: boolean;
  error: string | null;
  recipients: string[];
  creatorDailyLimit: number;
};

export function gmailPilotConfig(env: Record<string, string | undefined>) {
  const address = outreachEmail.safeParse(env.GMAIL_PILOT_ADDRESS?.trim());
  const recipients = (env.GMAIL_PILOT_RECIPIENTS ?? '')
    .split(',')
    .map((value) => outreachEmail.safeParse(value.trim()))
    .flatMap((result) => (result.success ? [result.data] : []));
  return {
    creatorDailyLimit:
      z.coerce
        .number()
        .int()
        .min(1)
        .max(300)
        .safeParse(env.GMAIL_CREATOR_DAILY_LIMIT).data ?? 0,
    address: address.success ? address.data : null,
    recipients: [...new Set(recipients)].filter(
      (value) => value !== address.data,
    ),
  };
}
