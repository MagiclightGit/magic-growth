export const briefSections = {
  tattoo: '国外纹身行业',
  local: '美国本地服务',
  competitor: '竞品与 AI 广告视频',
  social: '社媒热点',
} as const;

export type BriefCollectionStatus =
  | 'unconfigured'
  | 'not_executed'
  | 'failed'
  | 'succeeded_empty'
  | 'succeeded_with_items';

export const briefCollectionStatusMeta: Record<
  BriefCollectionStatus,
  {
    label: string;
    variant: 'warning' | 'danger' | 'neutral' | 'success' | 'info';
    headline: string;
    detail: string;
  }
> = {
  unconfigured: {
    label: '未配置来源',
    variant: 'warning',
    headline: '本期未采集：未配置启用来源',
    detail:
      '当前产品下暂无启用的订阅源，本期未执行自动采集。以下空白不代表市场没有新动态，请先登记并启用可采集来源。',
  },
  not_executed: {
    label: '窗口内未执行',
    variant: 'warning',
    headline: '本期未完成采集：窗口内无执行记录',
    detail:
      '已配置启用来源，但在本统计窗口内尚未产生采集运行记录，可能尚未到采集周期或后台采集暂未触发。',
  },
  failed: {
    label: '采集失败',
    variant: 'danger',
    headline: '本期采集失败：所有启用来源均未成功',
    detail:
      '本统计窗口内启用的订阅源均执行失败，无法确认是否存在新增动态，请前往来源设置排查错误原因。',
  },
  succeeded_empty: {
    label: '正常监测 · 零新增',
    variant: 'neutral',
    headline: '本期监测正常：暂未发现新的已核实动态',
    detail: '启用来源已在窗口内正常采集，但尚无通过人工核验的新增情报条目。',
  },
  succeeded_with_items: {
    label: '采集完成 · 有新增',
    variant: 'success',
    headline: '本期已汇总最新核验动态',
    detail: '已基于统计窗口内通过核验的新增情报与覆盖来源生成本期简报。',
  },
};

export interface BriefEntry {
  id: string;
  section: keyof typeof briefSections;
  title: string;
  summary: string;
  sourceUrl: string;
  publishedAt: string | null;
  action: string;
}

export interface BriefCoverageItem {
  name: string;
  state: 'succeeded' | 'failed' | 'pending' | 'unobserved';
  completedAt: string | null;
}

export interface BriefContent {
  entries: BriefEntry[];
  leads: BriefEntry[];
  coverage: BriefCoverageItem[];
  collectionStatus?: BriefCollectionStatus;
  totalSourceCount?: number;
  enabledSourceCount?: number;
  socialCoverageNote?: string;
}

export interface DailyBrief extends BriefContent {
  id: string;
  product: string;
  businessDate: string;
  windowStart: string;
  windowEnd: string;
  createdAt: string;
}

export function deriveBriefCollectionStatus(
  brief: Pick<
    BriefContent,
    'entries' | 'leads' | 'coverage' | 'collectionStatus'
  >,
): BriefCollectionStatus {
  if (brief.collectionStatus) return brief.collectionStatus;
  const hasItems = brief.entries.length > 0 || brief.leads.length > 0;
  if (hasItems) return 'succeeded_with_items';
  if (!brief.coverage.length) return 'unconfigured';
  const succeeded = brief.coverage.filter(
    (item) => item.state === 'succeeded',
  ).length;
  const failed = brief.coverage.filter(
    (item) => item.state === 'failed',
  ).length;
  if (succeeded > 0) return 'succeeded_empty';
  if (failed > 0 && failed === brief.coverage.length) return 'failed';
  return 'not_executed';
}
