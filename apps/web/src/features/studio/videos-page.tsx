import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  RefreshCw,
  Send,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  canWrite,
  formatZodError,
  studioAngleLabels,
  studioEditorialStatusLabels,
  studioOriginLabels,
  studioProductionStateLabels,
  studioPublicationInput,
  studioVideoRevisionInput,
  type StudioEditorialStatus,
  type StudioProductionJob,
  type StudioSummary,
  type StudioVideo,
} from '@guangmo/contracts';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';
import { ProductName, useProducts } from '@/features/products/product-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeading,
} from '@/components/page-state';
import { cn } from '@/lib/utils';
import { SocialPublishingPanel } from './social-publishing-panel';

const editorialTabs: { value: string; label: string }[] = [
  { value: 'unprocessed', label: '未处理' },
  { value: 'shortlisted', label: '待发布' },
  { value: 'used', label: '已使用' },
  { value: 'all', label: '全部' },
];

const originFilters: { value: string; label: string }[] = [
  { value: 'all', label: '全部来源' },
  { value: 'manual', label: '手动上传' },
  { value: 'ai', label: 'AI 生成' },
  { value: 'clone', label: '爆款复刻' },
  { value: 'daily_top5', label: '综合 Top5' },
  { value: 'burst', label: '飙升热点' },
  { value: 'idea', label: '灵感库发起' },
];

const editorialVariant: Record<
  StudioEditorialStatus,
  'info' | 'warning' | 'success' | 'neutral'
> = {
  unprocessed: 'warning',
  shortlisted: 'info',
  used: 'success',
  rejected: 'neutral',
};

function formatBudget(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function StudioVideosPage() {
  const { product } = useProducts();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'unprocessed';
  const origin = params.get('origin') ?? 'all';
  const selectedId = params.get('video');
  const [jobsOpen, setJobsOpen] = useState(false);

  const client = useQueryClient();
  const member = useQuery(memberQuery);
  const writable = canWrite(member.data?.role ?? 'viewer');

  const summary = useQuery({
    queryKey: ['studio-summary', product],
    queryFn: () =>
      api<StudioSummary>(
        '/studio/summary' +
          (product ? '?' + new URLSearchParams({ product }) : ''),
      ),
    refetchInterval: 15000,
  });

  const videos = useQuery({
    queryKey: ['studio-videos', product, status, origin],
    queryFn: () =>
      api<StudioVideo[]>(
        '/studio/videos?' +
          new URLSearchParams({
            status,
            origin,
            ...(product ? { product } : {}),
          }),
      ),
    refetchInterval: 15000,
  });

  const jobs = useQuery({
    queryKey: ['studio-jobs', product],
    queryFn: () =>
      api<StudioProductionJob[]>(
        '/studio/jobs' +
          (product ? '?' + new URLSearchParams({ product }) : ''),
      ),
    enabled: jobsOpen || (summary.data?.failedJobs ?? 0) > 0,
    refetchInterval: 10000,
  });

  const detail = useQuery({
    queryKey: ['studio-video', selectedId],
    queryFn: () => api<StudioVideo>(`/studio/videos/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const refreshAll = () => {
    void client.invalidateQueries({ queryKey: ['studio-videos'] });
    void client.invalidateQueries({ queryKey: ['studio-video'] });
    void client.invalidateQueries({ queryKey: ['studio-summary'] });
    void client.invalidateQueries({ queryKey: ['studio-jobs'] });
  };

  const retryJob = useMutation({
    mutationFn: (id: string) => post(`/studio/jobs/${id}/retry`, {}),
    onSuccess: () => {
      refreshAll();
      toast.success('已重新检查/排队生产任务');
    },
    onError: (err) => toast.error(err.message),
  });

  const setFilter = (key: string, value: string) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set(key, value);
        return next;
      },
      { replace: true },
    );
  };

  const setFilterSocial = (open: boolean) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (open) next.set('social', 'accounts');
      else next.delete('social');
      return next;
    });
  const setSelectedVideo = (id: string | null) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (id) next.set('video', id);
      else next.delete('video');
      return next;
    });
  };

  return (
    <>
      <PageHeading
        title="视频库"
        description="查看系统按规则生成的社媒短视频成片，支持分镜定位、自然语言提修改、选用与发布效果回填。"
        action={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setFilterSocial(true)}>
              社媒账号与发布
            </Button>
            <Dialog open={params.has('social')} onOpenChange={setFilterSocial}>
              <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                  <DialogTitle>社媒账号与发布</DialogTitle>
                  <DialogDescription>
                    在视频详情中选择账号，立即发布或设置排期。
                  </DialogDescription>
                </DialogHeader>
                {product ? (
                  <SocialPublishingPanel
                    key={product}
                    product={product}
                    writable={writable}
                  />
                ) : (
                  <p className="text-sm">请先在顶部选择一个产品。</p>
                )}
              </DialogContent>
            </Dialog>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setJobsOpen(true)}
            >
              生产任务队列
              {(summary.data?.inFlightJobs ?? 0) > 0 && (
                <Badge variant="info" className="ml-1">
                  {summary.data!.inFlightJobs}
                </Badge>
              )}
              {(summary.data?.failedJobs ?? 0) > 0 && (
                <Badge variant="danger" className="ml-1">
                  {summary.data!.failedJobs} 失败
                </Badge>
              )}
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link
                to={
                  product
                    ? `/studio/clones?product=${product}`
                    : '/studio/clones'
                }
              >
                爆款复刻
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link
                to={
                  product
                    ? `/studio/rules?view=rules&product=${product}`
                    : '/studio/rules?view=rules'
                }
              >
                热度规则
              </Link>
            </Button>
          </div>
        }
      />

      {summary.data && (
        <section
          aria-label="自动生产摘要"
          className="mb-4 space-y-2.5 rounded-lg border bg-card p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={
                  summary.data.providerConfigured ? 'success' : 'warning'
                }
              >
                {summary.data.providerConfigured
                  ? '渲染服务已接入'
                  : '渲染服务待配置'}
              </Badge>
              <span className="text-foreground font-medium">
                {summary.data.nextScheduleLabel}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 tabular-nums text-muted-foreground">
              <span>生成中 {summary.data.inFlightJobs}</span>
              <span
                className={
                  summary.data.failedJobs > 0
                    ? 'font-medium text-status-danger-fg'
                    : undefined
                }
              >
                失败 {summary.data.failedJobs}
              </span>
              {summary.data.dailyBudgetCents > 0 && (
                <span>
                  今日预算 {formatBudget(summary.data.settledTodayCents)} 实扣 /{' '}
                  {formatBudget(summary.data.reservedTodayCents)} 预占 / 上限{' '}
                  {formatBudget(summary.data.dailyBudgetCents)}
                </span>
              )}
            </div>
          </div>
          {!summary.data.providerConfigured && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-warning-fg/20 bg-status-warning-bg/50 px-3 py-2 text-xs text-status-warning-fg">
              <span>
                外部视频生成 API 尚未配置（VIDEO_PROVIDER_BASE_URL /
                VIDEO_PROVIDER_API_KEY）。系统会完成事件核验、脚本生成与模板匹配，并在渲染前保持“待提交”状态，不会伪造成片。
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setJobsOpen(true)}
              >
                查看任务状态
              </Button>
            </div>
          )}
        </section>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-3 pt-1">
        <nav aria-label="成片状态筛选" className="flex flex-wrap gap-1">
          {editorialTabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-current={status === tab.value ? 'page' : undefined}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors',
                status === tab.value
                  ? 'border-primary font-medium text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
              onClick={() => setFilter('status', tab.value)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-1 pb-1">
          {originFilters.map((item) => (
            <Button
              key={item.value}
              size="sm"
              variant={origin === item.value ? 'secondary' : 'ghost'}
              onClick={() => setFilter('origin', item.value)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      </div>

      {videos.isPending ? (
        <Loading />
      ) : videos.error ? (
        <ErrorState error={videos.error} retry={() => void videos.refetch()} />
      ) : !videos.data.length ? (
        <EmptyState
          title="当前筛选下暂无成片"
          description="按热度规则自动产出或从灵感库发起生产任务后，成片会自动进入这里；可先检查热度规则或任务队列。"
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" asChild>
                <Link
                  to={
                    product
                      ? `/studio/ideas?product=${product}`
                      : '/studio/ideas'
                  }
                >
                  去灵感库发起
                </Link>
              </Button>
              <Button size="sm" asChild>
                <Link
                  to={
                    product
                      ? `/studio/rules?view=rules&product=${product}`
                      : '/studio/rules?view=rules'
                  }
                >
                  配置热度规则
                </Link>
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {videos.data.map((video) => (
            <article
              key={video.id}
              className="flex flex-col justify-between rounded-lg border bg-card p-4 transition-colors hover:border-primary/40"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={editorialVariant[video.editorialStatus]}>
                      {studioEditorialStatusLabels[video.editorialStatus]}
                    </Badge>
                    <Badge variant="info">
                      {studioOriginLabels[video.origin]}
                    </Badge>
                    {video.origin !== 'manual' && (
                      <Badge variant="neutral">
                        {studioAngleLabels[video.angle]}
                      </Badge>
                    )}
                    {video.factStale && (
                      <Badge variant="danger">事实过期 · 冻结</Badge>
                    )}
                  </div>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {video.currentRevision?.durationSec
                      ? `${video.currentRevision.durationSec}s`
                      : '时长待定'}
                  </span>
                </div>
                <button
                  type="button"
                  className="text-left text-sm font-semibold leading-6 text-foreground hover:text-primary"
                  onClick={() => setSelectedVideo(video.id)}
                >
                  {video.title}
                </button>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                  <span>
                    <ProductName id={video.product} />
                  </span>
                  <span>
                    模板：{video.templateName ?? '默认结构'}
                    {video.templateVersionNumber
                      ? ` v${video.templateVersionNumber}`
                      : ''}
                  </span>
                  <span>v{video.currentRevision?.version ?? 1}</span>
                </div>
                {video.selectionReason && (
                  <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
                    {video.selectionReason}
                  </p>
                )}
              </div>
              <div className="mt-4 flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {dateTime(video.createdAt)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSelectedVideo(video.id)}
                >
                  <Film className="size-3.5" />
                  查看与编辑
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {selectedId && (
        <VideoDetailDialog
          video={detail.data}
          loading={detail.isPending}
          error={detail.error}
          writable={writable}
          onClose={() => setSelectedVideo(null)}
          onChanged={refreshAll}
        />
      )}

      <Dialog open={jobsOpen} onOpenChange={setJobsOpen}>
        <DialogContent className="max-h-[88svh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>视频生产任务队列</DialogTitle>
            <DialogDescription>
              展示事件核验、脚本生成、外部渲染、质检与费用结算状态；超时任务会先查询原任务避免重复扣费。
            </DialogDescription>
          </DialogHeader>
          {jobs.isPending ? (
            <Loading />
          ) : jobs.error ? (
            <ErrorState error={jobs.error} />
          ) : !jobs.data?.length ? (
            <EmptyState
              title="暂无生产任务"
              description="保存热度规则或从灵感库发起“交给系统做”后，后台任务会在此持续追踪。"
            />
          ) : (
            <div className="space-y-2.5">
              {jobs.data.map((job) => (
                <div
                  key={job.id}
                  className="space-y-2 rounded-lg border bg-card p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          job.productionState === 'ready'
                            ? 'success'
                            : job.productionState === 'failed' ||
                                job.productionState === 'fact_stale'
                              ? 'danger'
                              : job.productionState === 'result_pending' ||
                                  job.productionState === 'pending_submit'
                                ? 'warning'
                                : 'info'
                        }
                      >
                        {studioProductionStateLabels[job.productionState]}
                      </Badge>
                      <Badge variant="neutral">
                        {studioOriginLabels[job.origin]} ·{' '}
                        {studioAngleLabels[job.angle]}
                      </Badge>
                      <span className="font-medium text-foreground">
                        {job.eventTitle ?? job.windowKey}
                      </span>
                    </div>
                    <span className="tabular-nums text-muted-foreground">
                      {dateTime(job.updatedAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
                    <span>事实版本 v{job.factVersion}</span>
                    {job.providerTaskId && (
                      <span>服务任务 {job.providerTaskId}</span>
                    )}
                    <span>尝试 {job.attempts} 次</span>
                    {job.reservedCostCents > 0 && (
                      <span>预占 {formatBudget(job.reservedCostCents)}</span>
                    )}
                    {job.actualCostCents !== null && (
                      <span>实扣 {formatBudget(job.actualCostCents)}</span>
                    )}
                  </div>
                  {job.error && (
                    <p className="rounded bg-status-danger-bg/50 px-2.5 py-1.5 text-status-danger-fg">
                      {job.error}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    {job.videoId && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setJobsOpen(false);
                          setSelectedVideo(job.videoId);
                        }}
                      >
                        打开视频
                      </Button>
                    )}
                    {writable &&
                      ['failed', 'result_pending', 'pending_submit'].includes(
                        job.productionState,
                      ) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={retryJob.isPending}
                          onClick={() => retryJob.mutate(job.id)}
                        >
                          <RefreshCw className="size-3.5" />
                          {job.providerTaskId ? '先查询原任务状态' : '重试任务'}
                        </Button>
                      )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function VideoDetailDialog({
  video,
  loading,
  error,
  writable,
  onClose,
  onChanged,
}: {
  video?: StudioVideo;
  loading: boolean;
  error: Error | null;
  writable: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { product } = useProducts();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activeRevId, setActiveRevId] = useState<string>('');
  const [editRequest, setEditRequest] = useState('');
  const [editScene, setEditScene] = useState<
    'all' | 'opening' | 'fact' | 'explainer' | 'ending'
  >('all');
  const [attachUrl, setAttachUrl] = useState('');
  const [pubErrors, setPubErrors] = useState<Record<string, string>>({});
  const [defaultPublishedAt] = useState(() =>
    new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16),
  );

  const activeRev =
    video?.revisions.find((r) => r.id === activeRevId) ??
    video?.currentRevision ??
    null;

  const updateStatus = useMutation({
    mutationFn: (editorialStatus: StudioEditorialStatus) =>
      api(`/studio/videos/${video!.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ editorialStatus, revision: video!.revision }),
      }),
    onSuccess: () => {
      onChanged();
      toast.success('成片状态已更新（不会自动对外发布）');
    },
    onError: (err) => toast.error(err.message),
  });

  const submitRevision = useMutation({
    mutationFn: () =>
      post(`/studio/videos/${video!.id}/revisions`, {
        editRequest,
        scene: editScene,
        baseRevisionId: activeRev?.id,
        mediaUrl: attachUrl.trim() || null,
      }),
    onSuccess: () => {
      setEditRequest('');
      setAttachUrl('');
      onChanged();
      toast.success(
        attachUrl.trim()
          ? '新版本已保存，保留历史版本与快照'
          : '已创建自然语言修改任务，原版本保持不变',
      );
    },
    onError: (err) => toast.error(err.message),
  });

  const savePublication = useMutation({
    mutationFn: (payload: unknown) =>
      post(`/studio/videos/${video!.id}/publications`, payload),
    onSuccess: () => {
      setPubErrors({});
      onChanged();
      toast.success('发布结果已保存并关联至当前视频与模板版本');
    },
    onError: (err) => toast.error(err.message),
  });

  const download = useMutation({
    mutationFn: () =>
      api<{ url: string | null }>(
        `/studio/videos/${video!.id}/download` +
          (activeRev
            ? '?' + new URLSearchParams({ revisionId: activeRev.id })
            : ''),
      ),
    onSuccess: (res) => {
      if (res.url) window.open(res.url, '_blank', 'noopener,noreferrer');
      else toast.error('暂无可下载的成片链接');
    },
    onError: (err) => toast.error(err.message),
  });

  function seekTo(seconds: number) {
    if (videoRef.current) {
      videoRef.current.currentTime = seconds;
      void videoRef.current.play().catch(() => {});
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-4xl">
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorState error={error} />
        ) : video ? (
          <>
            <DialogHeader>
              <DialogTitle className="leading-7">{video.title}</DialogTitle>
              <DialogDescription>
                <ProductName id={video.product} /> ·{' '}
                {studioOriginLabels[video.origin]}
                {video.origin !== 'manual' &&
                  ` · ${studioAngleLabels[video.angle]} · 事实版本 v${video.factVersion}`}
              </DialogDescription>
            </DialogHeader>

            <SocialPublishingPanel
              key={activeRev?.id ?? video.id}
              product={video.product}
              video={video}
              writable={
                writable &&
                activeRev?.id === video.currentRevisionId &&
                (!product || product === video.product)
              }
            />

            {video.factStale && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-md border border-status-danger-fg/25 bg-status-danger-bg/60 px-3 py-2 text-xs text-status-danger-fg"
              >
                <AlertTriangle className="size-4 shrink-0" />
                关联事件的核心事实已更新，当前成片已冻结待复核，不可直接选用发布。
              </div>
            )}

            <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
              <div className="space-y-4">
                <div className="overflow-hidden rounded-lg border bg-muted/30">
                  {activeRev?.mediaUrl ? (
                    <video
                      ref={videoRef}
                      src={activeRev.mediaUrl}
                      poster={activeRev.coverUrl ?? undefined}
                      controls
                      className="max-h-96 w-full bg-black"
                    />
                  ) : (
                    <div className="flex min-h-56 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
                      <Film className="size-7 text-muted-foreground/60" />
                      <p className="font-medium text-foreground">
                        当前版本（v{activeRev?.version ?? 1}
                        ）尚未产出真实视频文件
                      </p>
                      <p>
                        接入外部视频生成服务或下方挂接真实成片 URL
                        后可直接播放与下载，绝不展示假播放预览。
                      </p>
                    </div>
                  )}
                </div>

                {activeRev && activeRev.segments.length > 0 && (
                  <section className="space-y-2" aria-label="分镜定位">
                    <p className="text-xs font-medium text-foreground">
                      分镜片段（点击跳转对应时刻）
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {activeRev.segments.map((seg) => (
                        <button
                          key={seg.key}
                          type="button"
                          onClick={() => seekTo(seg.startSec)}
                          className="rounded-md border bg-card p-2.5 text-left text-xs transition-colors hover:bg-primary-soft/35"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              {seg.label}
                            </span>
                            <span className="tabular-nums text-muted-foreground">
                              {seg.startSec}s–{seg.endSec}s
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-muted-foreground">
                            {seg.caption || seg.narration}
                          </p>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!activeRev?.mediaUrl || download.isPending}
                    onClick={() => download.mutate()}
                  >
                    <Download className="size-3.5" />
                    下载原片（不重新渲染）
                  </Button>
                  {writable && (
                    <>
                      <Button
                        size="sm"
                        disabled={
                          updateStatus.isPending ||
                          video.factStale ||
                          video.editorialStatus === 'shortlisted'
                        }
                        onClick={() => updateStatus.mutate('shortlisted')}
                      >
                        <CheckCircle2 className="size-3.5" />
                        选用进入待发布
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          updateStatus.isPending ||
                          video.editorialStatus === 'rejected'
                        }
                        onClick={() => updateStatus.mutate('rejected')}
                      >
                        <XCircle className="size-3.5" />
                        不采用（保留记录）
                      </Button>
                    </>
                  )}
                </div>

                <details className="rounded-lg border p-3 text-xs">
                  <summary className="cursor-pointer font-medium text-foreground">
                    为什么生成（选题原因 / 脚本 / 来源 / 规则与模板快照 / 质检）
                  </summary>
                  <div className="mt-3 space-y-3 text-muted-foreground">
                    <p>
                      <strong className="text-foreground">选题原因：</strong>
                      {video.selectionReason || '按热度规则自动入选'}
                    </p>
                    <p className="tabular-nums">
                      <strong className="text-foreground">版本快照：</strong>
                      规则 v{video.ruleVersionNumber ?? '—'} · 模板{' '}
                      {video.templateName ?? '默认'} v
                      {video.templateVersionNumber ?? '—'} · 事实 v
                      {video.factVersion}
                    </p>
                    {activeRev?.script && (
                      <div>
                        <p className="font-medium text-foreground">完整脚本</p>
                        <p className="mt-1 whitespace-pre-wrap rounded bg-muted/40 p-2.5 leading-5">
                          {activeRev.script}
                        </p>
                      </div>
                    )}
                    {video.sources.length > 0 && (
                      <div>
                        <p className="font-medium text-foreground">
                          核验来源（{video.sources.length}）
                        </p>
                        <ul className="mt-1 space-y-1">
                          {video.sources.map((s, i) => (
                            <li key={i}>
                              <a
                                href={s.url}
                                target="_blank"
                                rel="noreferrer"
                                className="break-all text-primary underline"
                              >
                                {s.title || s.url}
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {video.qcReport && (
                      <div>
                        <p className="font-medium text-foreground">
                          自动质检（{video.qcReport.passed ? '通过' : '待处理'}
                          ）
                        </p>
                        <ul className="mt-1 space-y-1">
                          {video.qcReport.checks.map((c) => (
                            <li key={c.key}>
                              {c.passed ? '✓' : '✗'} {c.label}：{c.detail}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </details>
              </div>

              <div className="space-y-4">
                <section className="space-y-2 rounded-lg border p-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold">
                      版本历史（{video.revisions.length}）
                    </h3>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {video.revisions.map((rev) => (
                      <Button
                        key={rev.id}
                        size="sm"
                        variant={
                          activeRev?.id === rev.id ? 'secondary' : 'outline'
                        }
                        onClick={() => setActiveRevId(rev.id)}
                      >
                        v{rev.version}
                      </Button>
                    ))}
                  </div>
                  {activeRev?.editRequest && (
                    <p className="text-xs text-muted-foreground">
                      本版修改意图（{activeRev.editScene ?? 'all'}）：
                      {activeRev.editRequest}
                    </p>
                  )}
                </section>

                {writable && (
                  <section className="space-y-3 rounded-lg border p-3.5">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                      <Sparkles className="size-3.5 text-primary" />
                      自然语言提出修改（另存新版本）
                    </h3>
                    <form
                      noValidate
                      className="space-y-2.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const parsed = studioVideoRevisionInput.safeParse({
                          editRequest,
                          scene: editScene,
                          baseRevisionId: activeRev?.id,
                          mediaUrl: attachUrl.trim() || null,
                        });
                        if (!parsed.success) {
                          toast.error(formatZodError(parsed.error).message);
                          return;
                        }
                        submitRevision.mutate();
                      }}
                    >
                      <select
                        className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                        value={editScene}
                        onChange={(e) =>
                          setEditScene(e.target.value as typeof editScene)
                        }
                      >
                        <option value="all">整片修改</option>
                        <option value="opening">仅修改开头</option>
                        <option value="fact">仅修改事实段</option>
                        <option value="explainer">仅修改解释段</option>
                        <option value="ending">仅修改结尾</option>
                      </select>
                      <Textarea
                        rows={3}
                        value={editRequest}
                        placeholder="例如：开头更直接、节奏更快、字幕放大、替换第 2 段镜头"
                        onChange={(e) => setEditRequest(e.target.value)}
                      />
                      <Input
                        type="url"
                        value={attachUrl}
                        placeholder="可选：直接挂接已导出成片的 HTTPS 链接"
                        onChange={(e) => setAttachUrl(e.target.value)}
                      />
                      <Button
                        size="sm"
                        disabled={submitRevision.isPending}
                        className="w-full"
                      >
                        {submitRevision.isPending
                          ? '提交中…'
                          : attachUrl.trim()
                            ? '保存为新版本'
                            : '提交异步修改生成'}
                      </Button>
                    </form>
                  </section>
                )}

                <section className="space-y-3 rounded-lg border p-3.5">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                    <Send className="size-3.5 text-primary" />
                    发布结果回填（幂等更新，关联精确版本）
                  </h3>
                  {video.publications.length > 0 && (
                    <ul className="space-y-2 text-xs">
                      {video.publications.map((pub) => (
                        <li
                          key={pub.id}
                          className="rounded-md bg-muted/40 p-2.5 tabular-nums"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              {pub.platform} · {pub.account}
                            </span>
                            <a
                              href={pub.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary underline"
                            >
                              发布链接
                            </a>
                          </div>
                          <p className="mt-1 text-muted-foreground">
                            窗口 {pub.windowHours}h · 播放 {pub.views} ·
                            归因关注 {pub.follows ?? '未知'} · 每千播放关注{' '}
                            {pub.followsPerThousand ?? '—'}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                  {writable && activeRev && (
                    <form
                      noValidate
                      className="space-y-2.5"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const f = new FormData(event.currentTarget);
                        const followsRaw = String(
                          f.get('follows') ?? '',
                        ).trim();
                        const pubAtRaw = String(f.get('publishedAt') ?? '');
                        const payload = {
                          videoRevisionId: activeRev.id,
                          platform: String(f.get('platform') ?? ''),
                          account: String(f.get('account') ?? ''),
                          url: String(f.get('url') ?? ''),
                          publishedAt: pubAtRaw
                            ? new Date(pubAtRaw).toISOString()
                            : new Date().toISOString(),
                          windowHours: Number(f.get('windowHours') || 24),
                          views: Number(f.get('views')),
                          follows:
                            followsRaw === '' ? null : Number(followsRaw),
                        };
                        const parsed =
                          studioPublicationInput.safeParse(payload);
                        if (!parsed.success) {
                          const formatted = formatZodError(parsed.error);
                          setPubErrors(formatted.fieldErrors);
                          toast.error(formatted.message);
                          return;
                        }
                        setPubErrors({});
                        savePublication.mutate(parsed.data);
                      }}
                    >
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          name="platform"
                          placeholder="平台（如 TikTok）*"
                          aria-invalid={
                            Boolean(pubErrors.platform) || undefined
                          }
                        />
                        <Input
                          name="account"
                          placeholder="发布账号 *"
                          aria-invalid={Boolean(pubErrors.account) || undefined}
                        />
                      </div>
                      <Input
                        name="url"
                        type="url"
                        placeholder="HTTPS 发布链接 *"
                        aria-invalid={Boolean(pubErrors.url) || undefined}
                      />
                      <div className="grid grid-cols-3 gap-2">
                        <Input
                          name="windowHours"
                          type="number"
                          min={1}
                          defaultValue={24}
                          placeholder="观察窗(h)"
                        />
                        <Input
                          name="views"
                          type="number"
                          min={0}
                          placeholder="播放量 *"
                        />
                        <Input
                          name="follows"
                          type="number"
                          min={0}
                          placeholder="归因关注(可空)"
                        />
                      </div>
                      <Input
                        name="publishedAt"
                        type="datetime-local"
                        defaultValue={defaultPublishedAt}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        未知归因关注请留空，不把账号整体涨粉强行归因于单条作品；零播放不计算关注率。
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full"
                        disabled={savePublication.isPending}
                      >
                        {savePublication.isPending
                          ? '保存中…'
                          : '保存发布结果（标记已使用）'}
                      </Button>
                    </form>
                  )}
                </section>
              </div>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
