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

export const creatorTypePresets = [
  '纹身师',
  '纹身内容/测评',
  '艺术/插画',
  '生活方式/时尚',
  '科技/AI工具',
  '娱乐/短剧',
  '其他',
] as const;
export type CreatorTypePreset = (typeof creatorTypePresets)[number];

export const creatorCountryOptions = [
  { code: 'US', label: '美国' },
  { code: 'GB', label: '英国' },
  { code: 'CA', label: '加拿大' },
  { code: 'AU', label: '澳大利亚' },
  { code: 'DE', label: '德国' },
  { code: 'FR', label: '法国' },
  { code: 'ES', label: '西班牙' },
  { code: 'IT', label: '意大利' },
  { code: 'NL', label: '荷兰' },
  { code: 'SE', label: '瑞典' },
  { code: 'PL', label: '波兰' },
  { code: 'BR', label: '巴西' },
  { code: 'MX', label: '墨西哥' },
  { code: 'JP', label: '日本' },
  { code: 'KR', label: '韩国' },
  { code: 'IN', label: '印度' },
  { code: 'SG', label: '新加坡' },
  { code: 'PH', label: '菲律宾' },
  { code: 'ID', label: '印尼' },
  { code: 'CN', label: '中国' },
  { code: 'TW', label: '中国台湾' },
  { code: 'HK', label: '中国香港' },
] as const;

const countryLabelMap = new Map<string, string>(
  creatorCountryOptions.map((item) => [item.code, item.label]),
);

export function normalizeCountryCode(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

export function formatCountryLabel(code: string | null | undefined): string {
  const normalized = normalizeCountryCode(code);
  if (!normalized) return '未知国家';
  const preset = countryLabelMap.get(normalized);
  if (preset) return `${preset} (${normalized})`;
  try {
    const names = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
    const display = names.of(normalized);
    if (display && display !== normalized) return `${display} (${normalized})`;
  } catch {
    // fallback to raw ISO-2 code
  }
  return normalized;
}

export function inferCreatorType(signals: {
  name?: string | null;
  description?: string | null;
  videoTitle?: string | null;
  keyword?: string | null;
}): CreatorTypePreset | null {
  const haystack = [
    signals.name ?? '',
    signals.description ?? '',
    signals.videoTitle ?? '',
    signals.keyword ?? '',
  ]
    .join(' ')
    .toLowerCase();
  if (!haystack.trim()) return null;

  if (
    /\b(?:tattoo\s*artist|tattooer|tattooist|ink\s*studio|tattoo\s*studio|tattoo\s*shop|tattoo\s*machine|tattooing|microblading|handpoke|stick\s*and\s*poke|blackwork\s*artist|realism\s*tattoo)\b|纹身师|刺青师|纹身工作室/iu.test(
      haystack,
    )
  ) {
    return '纹身师';
  }
  if (
    /\b(?:tattoo|tattoos|tattooed|inked|piercing|sleeve\s*tattoo|flash\s*sheet|cover\s*up\s*tattoo|tattoo\s*ideas|tattoo\s*design|temporary\s*tattoo)\b|纹身|刺青/iu.test(
      haystack,
    )
  ) {
    return '纹身内容/测评';
  }
  if (
    /\b(?:illustration|illustrator|drawing|sketch|sketchbook|procreate|painting|painter|fine\s*art|concept\s*art|digital\s*art|graphic\s*design|calligraphy|graffiti)\b|插画|手绘|绘画|美术|设计师/iu.test(
      haystack,
    )
  ) {
    return '艺术/插画';
  }
  if (
    /\b(?:ai\s*tool|chatgpt|midjourney|sora|runway|tech\s*review|software|saas|app\s*review|gadget|coding|developer|artificial\s*intelligence)\b|ai工具|科技|测评|数码|软件/iu.test(
      haystack,
    )
  ) {
    return '科技/AI工具';
  }
  if (
    /\b(?:fashion|streetwear|outfit|ootd|lifestyle|vlog|beauty|makeup|skincare|menswear|style\s*tips|fitness|gym)\b|穿搭|时尚|生活方式|美妆|潮流/iu.test(
      haystack,
    )
  ) {
    return '生活方式/时尚';
  }
  if (
    /\b(?:drama|short\s*film|comedy|skit|anime|manga|gaming|gamer|movie\s*recap|storytime|animation)\b|短剧|影视|动漫|游戏|娱乐/iu.test(
      haystack,
    )
  ) {
    return '娱乐/短剧';
  }
  return null;
}

export const creatorTypeSchema = z
  .string()
  .trim()
  .max(40, '博主类型最多 40 字符')
  .refine((value) => !value.includes('\0'), '博主类型含无效字符');

export const creatorCountrySchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(
    (value) => value === '' || /^[A-Z]{2}$/.test(value),
    '国家须为 2 位 ISO 国家代码（如 US、GB、CA）',
  );

export const creatorProfileUpdateInput = z
  .object({
    creatorType: z
      .union([creatorTypeSchema, z.null()])
      .transform((value) => (value ? value : null))
      .optional(),
    country: z
      .union([creatorCountrySchema, z.null()])
      .transform((value) => (value ? value : null))
      .optional(),
  })
  .refine(
    (value) => value.creatorType !== undefined || value.country !== undefined,
    '请至少填写博主类型或国家',
  );
export type CreatorProfileUpdateInput = z.infer<
  typeof creatorProfileUpdateInput
>;

export const creatorBulkProfileUpdateInput = z
  .object({
    creatorIds: z
      .array(z.uuid())
      .min(1, '请至少选择一位创作者')
      .max(500, '单次最多更新 500 位创作者'),
    creatorType: z
      .union([creatorTypeSchema, z.null()])
      .transform((value) => (value ? value : null))
      .optional(),
    country: z
      .union([creatorCountrySchema, z.null()])
      .transform((value) => (value ? value : null))
      .optional(),
  })
  .refine(
    (value) => value.creatorType !== undefined || value.country !== undefined,
    '请至少选择要更新的博主类型或国家',
  );
export type CreatorBulkProfileUpdateInput = z.infer<
  typeof creatorBulkProfileUpdateInput
>;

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
  creatorType: creatorTypeSchema
    .optional()
    .transform((value) => (value ? value : undefined)),
  country: creatorCountrySchema
    .optional()
    .transform((value) => (value ? value : undefined)),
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
  country?: string | null;
  defaultLanguage?: string | null;
};

export type YouTubeCandidate = {
  name: string;
  source: YouTubeSource;
  token: string;
  email?: string | null;
  creatorType?: string | null;
  country?: string | null;
};
export type CreatorEnrichEmailsResult = {
  scanned: number;
  enriched: number;
  remaining: number;
  nextOffset: number;
  items: { id: string; name: string; email: string; source: string }[];
};
export type CreatorEnrichProfilesResult = {
  scanned: number;
  updatedCountry: number;
  updatedType: number;
  remaining: number;
};
export type CreatorReadyIdsResult = {
  total: number;
  ids: string[];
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
  limit: z.number().int().min(1).max(50),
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
  requireEmail: z.boolean().default(false),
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
export function youtubeEmailTarget(value: string | undefined) {
  return z.coerce.number().int().min(1).max(1000).safeParse(value).data ?? 0;
}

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
    pagesSearched?: number;
    cursor?: {
      order: 'relevance' | 'date';
      pageToken?: string;
      emptyPages: number;
    };
    exhausted?: boolean;
    scannedChannelIds?: string[];
    stopReason?: string;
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
    mode: z.enum(['eastern_random', 'custom']).default('eastern_random'),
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
      }, '请输入有效的 IANA 时区')
      .optional(),
    startsAt: localSendTime.optional(),
    endsAt: localSendTime.optional(),
    weekdaysOnly: z.boolean().default(false),
  })
  .refine(
    (plan) =>
      plan.mode === 'eastern_random' ||
      (Boolean(plan.timezone) &&
        Boolean(plan.startsAt) &&
        Boolean(plan.endsAt) &&
        plan.startsAt! < plan.endsAt!),
    {
      message: '发送窗口的结束时间须晚于开始时间',
      path: ['endsAt'],
    },
  );

export type OutreachFollowupPlan = z.infer<typeof outreachFollowupPlan>;

export const magicTattooTemplateIds = [
  'partnership',
  'sponsorship',
  'general',
  'paid',
] as const;
export const magicTattooTemplateId = z.enum(magicTattooTemplateIds);
export type MagicTattooTemplateId = z.infer<typeof magicTattooTemplateId>;
export type OutreachMailTemplate = {
  id: MagicTattooTemplateId;
  name: string;
  description: string;
  subject: string;
  body: string;
  html: string;
};

export const outreachSendInput = z.object({
  confirmed: z.boolean().default(false),
  scheduleMode: z
    .enum(['eastern_random', 'immediate'])
    .default('eastern_random'),
  key: z.uuid(),
  creatorId: z.uuid(),
  mailbox: outreachEmail.optional(),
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
  templatePool: z.literal('magictattoo').optional(),
  templateId: magicTattooTemplateId.optional(),
  followupPlan: outreachFollowupPlan.optional(),
});
export const personalTemplateInput = outreachSendInput
  .pick({ subject: true, body: true })
  .extend({ revision: z.number().int().nonnegative() })
  .strict();
export type PersonalTemplate = z.infer<typeof personalTemplateInput>;

export function personalizeOutreach(
  template: Pick<PersonalTemplate, 'subject' | 'body'>,
  name: string,
) {
  const recipient = name.replace(/\s+/g, ' ').trim() || 'there';
  const render = (text: string) =>
    text.trim().replaceAll('{{name}}', () => recipient);
  return { subject: render(template.subject), body: render(template.body) };
}
export const outreachBatchSendInput = z.object({
  creatorIds: z
    .array(z.uuid())
    .min(1, '请至少选择一位创作者')
    .max(500, '单次最多可为 500 位创作者排期发信'),
  confirmed: z.literal(true),
  scheduleMode: z
    .enum(['eastern_random', 'immediate'])
    .default('eastern_random'),
  mailbox: outreachEmail.optional(),
  subject: outreachSendInput.shape.subject.optional(),
  body: mailBody.optional(),
  templatePool: z.literal('magictattoo').optional(),
  templateId: magicTattooTemplateId.optional(),
  followupPlan: outreachFollowupPlan.optional(),
});
export type OutreachBatchSendInput = z.infer<typeof outreachBatchSendInput>;
export type OutreachBatchSendResult = {
  queued: number;
  skipped: { creatorId: string; name: string; reason: string }[];
};
export const outreachFollowupInput = z.object({
  step: z.union([z.literal(1), z.literal(2)]).default(1),
  body: outreachSendInput.shape.body,
  sendAt: z.iso.datetime(),
});

export function formatReplySubject(raw: string): string {
  const base = raw
    .trim()
    .replace(/^(?:re:\s*)+/i, '')
    .trim();
  const prefixed = base ? `Re: ${base}` : 'Re: Partnership';
  return prefixed.slice(0, 120);
}

export type MailFile = {
  id: string;
  filename: string;
  size: number;
  imageType: string | null;
  available: boolean;
};
export const mailFileLimit = 10 * 1024 * 1024;
export const mailFileName = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(
    /^[^/\\\p{Cc}\p{Cf}]+\.(?:png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|csv|txt|zip|mp4|mov|mp3)$/iu,
    '请使用图片、PDF、Office、CSV、TXT、ZIP 或音视频文件',
  );
export const replyFiles = z
  .array(
    z.object({
      filename: mailFileName,
      content: z
        .base64()
        .min(4)
        .max(Math.ceil(mailFileLimit / 3) * 4),
    }),
  )
  .max(8)
  .refine(
    (files) =>
      files.reduce(
        (sum, file) =>
          sum +
          (file.content.length * 3) / 4 -
          (file.content.endsWith('==')
            ? 2
            : file.content.endsWith('=')
              ? 1
              : 0),
        0,
      ) <= mailFileLimit,
    '附件总计不能超过 10 MB',
  );
export function mailImageType(content: string) {
  const signature = atob(content.slice(0, 16));
  if (signature.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (signature.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(signature)) return 'image/gif';
  if (signature.startsWith('RIFF') && signature.slice(8) === 'WEBP')
    return 'image/webp';
  return null;
}
export const outreachReplySendInput = z.object({
  attachments: replyFiles.optional(),
  key: z.uuid(),
  subject: outreachSendInput.shape.subject.optional(),
  body: mailBody,
});
export type OutreachReplySendInput = z.infer<typeof outreachReplySendInput>;
export type OutreachReplySendResult = {
  id: string;
  status: OutreachStatus;
  subject: string;
  mailbox: string;
  recipient: string;
};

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

export const riskResults = [
  '已退订并移除营销名单',
  '已核实，无需进一步处理',
  '误判，解除风险提醒',
] as const;
export const riskResolutionInput = z
  .object({
    result: z.enum(riskResults),
    note: z.string().trim().max(500).default(''),
  })
  .strict();
export type RiskResolution = z.infer<typeof riskResolutionInput> & {
  actorId: string;
  actorName: string;
  at: string;
};
export type OutreachInboxItem = {
  resolution?: RiskResolution | null;
  intent?: ReturnType<typeof import('./outreach-intent.js').replyIntent>;
  id: string;
  rootId: string;
  creatorId: string;
  creatorName: string;
  creatorType?: string | null;
  country?: string | null;
  provider: OutreachProvider;
  mailbox: string;
  sender: string;
  subject: string;
  receivedAt: string;
  excerpt: string;
  category: ReplyCategory | null;
  ownerId: string | null;
  ownerName: string | null;
  unsubscribed: boolean;
  replyCount: number;
  latestOperatorReply: {
    id: string;
    status: OutreachStatus;
    sendAt: string;
    sentAt: string | null;
    error: string | null;
  } | null;
};
export type OutreachReplyOriginal = {
  subject: string | null;
  text: string;
  html: string | null;
  truncated: boolean;
};

export type OutreachMailPreview = {
  attachments?: MailFile[];
  sender: string;
  recipient: string;
  occurredAt: string | null;
  original: OutreachReplyOriginal | null;
  savedExcerpt: string;
};

export type AttachmentSync = {
  status: 'queued' | 'running' | 'done' | 'failed';
  message: string;
};
export type OutreachThreadInboundItem = {
  attachmentSync?: AttachmentSync | null;
  attachments?: MailFile[];
  resolution?: RiskResolution | null;
  unsubscribed?: boolean;
  intent?: ReturnType<typeof import('./outreach-intent.js').replyIntent>;
  kind: 'inbound';
  id: string;
  sender: string;
  recipient: string;
  subject: string;
  body: string;
  original: OutreachReplyOriginal | null;
  at: string;
  category: ReplyCategory | null;
  ownerId: string | null;
  ownerName: string | null;
};

export type OutreachThreadOutboundItem = {
  attachments?: MailFile[];
  kind: 'outbound_followup' | 'outbound_reply';
  id: string;
  replyToReplyId: string | null;
  mailbox: string;
  recipient: string;
  subject: string;
  body: string;
  status: OutreachStatus;
  error: string | null;
  at: string;
  sendAt: string;
  sentAt: string | null;
  actorName: string | null;
};

export type OutreachThreadItem =
  OutreachThreadInboundItem | OutreachThreadOutboundItem;

export type OutreachInboxDetail = OutreachMailPreview & {
  id: string;
  rootId: string;
  creatorId: string;
  creatorName: string;
  creatorType?: string | null;
  country?: string | null;
  provider: OutreachProvider;
  mailbox: string;
  category: ReplyCategory | null;
  ownerId: string | null;
  ownerName: string | null;
  unsubscribed: boolean;
  mailboxAvailable: boolean;
  mailboxPaused: boolean;
  mailboxError: string | null;
  rootSubject: string;
  defaultReplySubject: string;
  thread: {
    root: {
      id: string;
      mailbox: string;
      recipient: string;
      subject: string;
      body: string;
      sentAt: string | null;
    };
    items: OutreachThreadItem[];
  };
};
export type OutreachToday = {
  newCreators: number;
  newCreatorsWithEmail: number;
  dailyEmailGoal: number;
  readyToSend: number;
  missingEmail: number;
  sent: number;
  inbound: number;
  interested: number;
  agreements: number;
  personalDecisions: number;
  failedRuns: number;
};

export type CreatorPoolSummary = {
  withEmail: number;
  readyToSend: number;
  contacted: number;
  sent: number;
  missingEmail: number;
  todayWithEmail: number;
  dailyEmailGoal: number;
  countries: { code: string; count: number }[];
  creatorTypes: { type: string; count: number }[];
  missingCountry: number;
  missingType: number;
};

export const creatorOutreachStatus = z.enum([
  'unsent',
  'queued',
  'sending',
  'sent',
  'failed',
  'stopped',
  'uncertain',
  'contacted',
]);
export type CreatorOutreachStatus = z.infer<typeof creatorOutreachStatus>;
export type CreatorOutreachState = Exclude<CreatorOutreachStatus, 'contacted'>;

export type Creator = {
  id: string;
  link: string;
  name: string;
  email: string;
  creatorType?: string | null;
  country?: string | null;
  batchId: string | null;
  createdAt: string;
  youtubeSource?: YouTubeSource | null;
  engagement?: CreatorEngagement | null;
  contactVerification?: ContactVerification | null;
  hasContact?: boolean;
  unsubscribed?: boolean;
  outreachState?: CreatorOutreachState;
  outreachSentAt?: string | null;
  sentMail?: { id: string; subject: string; excerpt: string } | null;
  deletedAt?: string | null;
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
export type OutreachProvider = 'gmail' | 'resend';
export type OutreachMessage = {
  attachments?: MailFile[];
  id: string;
  creatorId: string;
  parentId: string | null;
  replyToReplyId?: string | null;
  followupStep: 1 | 2;
  automaticFollowups: boolean;
  followupsStoppedAt: string | null;
  mailbox: string;
  provider: OutreachProvider;
  resendId: string | null;
  templateId: string | null;
  recipient: string;
  unsubscribed?: boolean;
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
  attachmentSync?: AttachmentSync | null;
  original?: OutreachReplyOriginal | null;
  attachments?: MailFile[];
  resolution?: RiskResolution | null;
  unsubscribed?: boolean;
  intent?: ReturnType<typeof import('./outreach-intent.js').replyIntent>;
  id: string;
  sender: string;
  body: string;
  subject?: string | null;
  category?: ReplyCategory | null;
  ownerName?: string | null;
  receivedAt: string;
};
export type OutreachMailboxItem = {
  address: string;
  provider: OutreachProvider;
  displayName: string;
  status: 'unconfigured' | 'pending' | 'connected' | 'failed';
  paused: boolean;
  enabled: boolean;
  dailyLimit: number;
  sentToday: number;
  queuedCount: number;
  error: string | null;
  checkedAt: string | null;
  replacedBy: string | null;
  managedInDb: boolean;
};
export type OutreachMailbox = {
  address: string | null;
  addresses: string[];
  status: 'unconfigured' | 'pending' | 'connected' | 'failed';
  paused: boolean;
  error: string | null;
  recipients: string[];
  creatorDailyLimit: number;
  resendDailyLimit: number;
  mailboxes: OutreachMailboxItem[];
  gmailOAuthConfigured?: boolean;
};

const gmailAppPassword = z
  .string()
  .transform((value) => value.replace(/\s+/g, ''))
  .pipe(
    z
      .string()
      .min(8, '应用专用密码至少 8 位（Google 为 16 位）')
      .max(128, '应用专用密码过长')
      .refine((value) => !value.includes('\0'), '应用专用密码含无效字符'),
  );

const mailboxDisplayName = z
  .string()
  .trim()
  .max(80, '发件人显示名最多 80 字符')
  .refine(
    (value) => [...value].every((char) => char.charCodeAt(0) >= 32),
    '发件人显示名不得包含控制字符',
  )
  .default('');

export const gmailMailboxOAuthInput = z.object({
  address: outreachEmail,
  displayName: mailboxDisplayName,
  dailyLimit: z.coerce.number().int().min(1).max(200).default(40),
});

export const gmailMailboxCreateInput = gmailMailboxOAuthInput.extend({
  appPassword: gmailAppPassword,
  smtpHost: z.string().trim().min(1).max(200).default('smtp.gmail.com'),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(465),
  imapHost: z.string().trim().min(1).max(200).default('imap.gmail.com'),
  imapPort: z.coerce.number().int().min(1).max(65535).default(993),
});
export type GmailMailboxCreateInput = z.infer<typeof gmailMailboxCreateInput>;

export const gmailMailboxUpdateInput = z.object({
  displayName: mailboxDisplayName.optional(),
  appPassword: z
    .union([gmailAppPassword, z.literal('')])
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
  dailyLimit: z.coerce.number().int().min(1).max(200).optional(),
  paused: z.boolean().optional(),
  enabled: z.boolean().optional(),
});
export type GmailMailboxUpdateInput = z.infer<typeof gmailMailboxUpdateInput>;

export const gmailMailboxReplaceInput = z.object({
  newAddress: outreachEmail,
  displayName: mailboxDisplayName,
  appPassword: gmailAppPassword,
  dailyLimit: z.coerce.number().int().min(1).max(200).default(40),
  migrateQueued: z.boolean().default(true),
});
export type GmailMailboxReplaceInput = z.infer<typeof gmailMailboxReplaceInput>;

function emailList(value: string | undefined) {
  return [
    ...new Set(
      (value ?? '')
        .split(',')
        .map((value) => outreachEmail.safeParse(value.trim()))
        .flatMap((result) => (result.success ? [result.data] : [])),
    ),
  ];
}

export function outreachMailConfig(env: Record<string, string | undefined>) {
  const configured = emailList(env.RESEND_OUTREACH_FROM);
  const addresses = configured.length <= 20 ? configured.sort() : [];
  const recipients = emailList(env.RESEND_OUTREACH_TEST_RECIPIENTS);
  return {
    creatorDailyLimit:
      z.coerce
        .number()
        .int()
        .min(1)
        .max(300)
        .safeParse(env.RESEND_OUTREACH_DAILY_LIMIT).data ?? 0,
    address: addresses[0] ?? null,
    addresses,
    recipients: recipients.filter((value) => !addresses.includes(value)),
  };
}
