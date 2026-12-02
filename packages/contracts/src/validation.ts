import type { ZodError } from 'zod';

const fieldLabels: Record<string, string> = {
  title: '标题',
  summary: '摘要',
  sourceUrl: '来源链接',
  url: '来源链接',
  evidence: '来源依据',
  sources: '来源与依据',
  category: '类型',
  product: '产品',
  market: '市场',
  vertical: '所属行业',
  claimType: '信息性质',
  publishedAt: '来源发布日期',
  eventStartsAt: '活动开始日期',
  eventEndsAt: '活动结束日期',
  language: '原文语言',
  tags: '标签',
  suggestedAction: '建议行动',
  assigneeId: '负责人',
  channel: '渠道',
  kind: '任务类型',
  priority: '优先级',
  dueAt: '截止时间',
  status: '状态',
  result: '结果说明',
  goal: '研究目标',
  hour: '执行小时',
  minute: '执行分钟',
  timezone: '时区',
  name: '名称',
  description: '产品简介',
  researchSubject: '研究对象',
  targetUsers: '目标用户',
  primaryMarkets: '主要市场',
  exampleQuestions: '示例问题',
  competitorFocusExample: '竞品关注示例',
  creativeType: '素材类型',
  platform: '平台',
  website: '官网',
  intervalHours: '研究间隔',
  focus: '关注重点',
  reason: '审核原因',
  targetId: '目标情报',
  categories: '题材范围',
  weights: '热度权重',
  previewId: '规则预览',
  hook: '开头钩子',
  sequence: '正文结构',
  editRequest: '修改意见',
  account: '发布账号',
  views: '播放量',
  follows: '新增关注',
  text: '反馈内容',
  images: '截图',
};

const dateFields = new Set([
  'publishedAt',
  'eventStartsAt',
  'eventEndsAt',
  'dueAt',
  'observedAt',
]);

function isChineseMessage(message: string) {
  return /[\u4e00-\u9fff]/.test(message);
}

function fieldKeyFromPath(path: PropertyKey[]) {
  if (!path.length) return '';
  return path.map((segment) => String(segment)).join('.');
}

function leafFieldName(path: PropertyKey[]) {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const segment = path[index];
    if (typeof segment === 'string' && segment !== 'candidate') return segment;
  }
  return '';
}

export function formatZodIssue(issue: ZodError['issues'][number]): string {
  const leaf = leafFieldName(issue.path);
  const label = fieldLabels[leaf] ?? '';
  if (isChineseMessage(issue.message)) {
    return label && !issue.message.includes(label)
      ? `${label}：${issue.message}`
      : issue.message;
  }
  if (dateFields.has(leaf)) {
    return `${label || '日期'}无效，请使用 YYYY-MM-DD 或带时区的 ISO 时间`;
  }
  if (leaf === 'assigneeId') return '请选择负责人';
  if (leaf === 'creativeType') return '请选择素材类型';
  if (leaf === 'product') return '请选择所属产品';
  if (leaf === 'url' || leaf === 'sourceUrl' || leaf === 'website') {
    return `${label || '链接'}格式无效，请填写完整的 http(s) 网址`;
  }
  if (issue.code === 'too_small') {
    if ('minimum' in issue && typeof issue.minimum === 'number') {
      if (issue.origin === 'array') {
        return `${label || '列表'}至少需要 ${issue.minimum} 项`;
      }
      if (issue.origin === 'number') {
        return `${label || '数值'}不能小于 ${issue.minimum}`;
      }
      if (issue.minimum <= 1) return `请填写${label || '必填项'}`;
      return `${label || '该字段'}至少需要 ${issue.minimum} 个字符`;
    }
    return `请填写${label || '必填项'}`;
  }
  if (issue.code === 'too_big') {
    if ('maximum' in issue && typeof issue.maximum === 'number') {
      if (issue.origin === 'array') {
        return `${label || '列表'}最多允许 ${issue.maximum} 项`;
      }
      if (issue.origin === 'number') {
        return `${label || '数值'}不能大于 ${issue.maximum}`;
      }
      return `${label || '该字段'}不能超过 ${issue.maximum} 个字符`;
    }
    return `${label || '该字段'}超出长度限制`;
  }
  if (issue.code === 'invalid_format') {
    if ('format' in issue && issue.format === 'email')
      return '请填写有效的邮箱地址';
    if ('format' in issue && issue.format === 'url')
      return `${label || '链接'}格式无效，请填写完整的 http(s) 网址`;
    if ('format' in issue && issue.format === 'uuid')
      return `${label || '标识'}格式无效`;
    return `${label || '该字段'}格式无效`;
  }
  if (issue.code === 'invalid_value') {
    return `请选择有效的${label || '选项'}`;
  }
  if (issue.code === 'invalid_type') {
    return `请填写有效的${label || '内容'}`;
  }
  if (issue.code === 'invalid_union') {
    return `${label || '该字段'}格式无效`;
  }
  return `${label || '输入内容'}无效，请检查后重试`;
}

export function formatZodError(error: ZodError): {
  message: string;
  fieldErrors: Record<string, string>;
} {
  const fieldErrors: Record<string, string> = {};
  const messages: string[] = [];
  for (const issue of error.issues) {
    const formatted = formatZodIssue(issue);
    const key = fieldKeyFromPath(issue.path) || '_form';
    const normalizedKey = key.startsWith('candidate.')
      ? key.slice('candidate.'.length)
      : key;
    if (!fieldErrors[normalizedKey]) fieldErrors[normalizedKey] = formatted;
    if (!messages.includes(formatted)) messages.push(formatted);
  }
  return {
    message: messages.join('；') || '请检查填写内容',
    fieldErrors,
  };
}
