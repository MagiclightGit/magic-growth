import { TikTokImport } from './tiktok-import';
import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Film,
  ImagePlus,
  Layers,
  Loader2,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  canWrite,
  type MagicLightConnectionStatus,
  type MagicLightModelOption,
  type StudioCloneProductImage,
  type StudioCloneResult,
  type StudioCloneRun,
} from '@guangmo/contracts';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeading,
} from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useProducts } from '@/features/products/product-context';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';
import { MagicLightConnectionBar } from './magiclight-connection-bar';
import { RemixEditor, RemixDetail } from './remix-editor';

const LANGUAGE_OPTIONS = [
  { value: 'en', label: '英语 (en)' },
  { value: 'zh', label: '中文 (zh)' },
  { value: 'es', label: '西班牙语 (es)' },
  { value: 'ja', label: '日语 (ja)' },
  { value: 'ko', label: '韩语 (ko)' },
  { value: 'de', label: '德语 (de)' },
  { value: 'fr', label: '法语 (fr)' },
  { value: 'pt', label: '葡萄牙语 (pt)' },
] as const;

const FALLBACK_MODELS: MagicLightModelOption[] = [
  {
    id: 'seedance2_0fast',
    label: 'Seedance 2.0 Fast',
    durations: [5, 8, 10, 12, 15],
    ratios: ['9:16', '16:9'],
    resolutions: ['720'],
  },
  {
    id: 'seedance2_5',
    label: 'Seedance 2.5',
    durations: [5, 8, 10, 15, 20, 30],
    ratios: ['9:16', '16:9'],
    resolutions: ['720'],
  },
  {
    id: 'seedance2_0',
    label: 'Seedance 2.0',
    durations: [5, 8, 10, 12, 15],
    ratios: ['9:16', '16:9'],
    resolutions: ['720'],
  },
  {
    id: 'seedance2_0mini',
    label: 'Seedance 2.0 Mini',
    durations: [5, 8, 10, 12, 15],
    ratios: ['9:16', '16:9'],
    resolutions: ['720'],
  },
];

function runBadge(run: StudioCloneRun): {
  label: string;
  variant: 'info' | 'warning' | 'success' | 'danger' | 'neutral';
} {
  if (run.remoteTaskId.startsWith('v2v:') && run.stage === 'unknown')
    return { label: '待核实', variant: 'warning' };
  if (run.runStatus === 'parsing') {
    return { label: 'AI 拆解中', variant: 'info' };
  }
  if (run.runStatus === 'failed') {
    return { label: '拆解失败', variant: 'danger' };
  }
  if (run.generationStatus === 'queued') {
    return { label: '生成成片中', variant: 'info' };
  }
  if (run.generationStatus === 'ready') {
    return { label: '已出片入库', variant: 'success' };
  }
  if (run.generationStatus === 'failed') {
    return { label: '生成失败', variant: 'danger' };
  }
  return { label: '待改写脚本', variant: 'warning' };
}

async function uploadMediaFile(file: File): Promise<{ url: string }> {
  const ext =
    file.name
      .split('.')
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, '') || 'mp4';
  const res = await fetch(
    `/api/studio/magiclight/upload?ext=${encodeURIComponent(ext)}`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    },
  );
  const text = await res.text();
  const body = text
    ? (JSON.parse(text) as { url?: string; message?: string })
    : {};
  if (!res.ok || !body.url) {
    throw new Error(body.message || `上传失败（HTTP ${res.status}）`);
  }
  return { url: body.url };
}

function readLocalVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration * 10) / 10
          : null;
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    video.src = url;
  });
}

export default function StudioClonesPage() {
  const { product, active } = useProducts();
  const member = useQuery(memberQuery);
  const writable =
    Boolean(member.data) &&
    canWrite(member.data!.role) &&
    active.some((item) => item.id === product);
  const admin = member.data?.role === 'admin';
  const client = useQueryClient();

  const [mode, setMode] = useState<'create' | 'detail' | 'remix'>('detail');
  const [reuse, setReuse] = useState<StudioCloneRun>();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const mlStatus = useQuery({
    queryKey: ['studio-magiclight'],
    queryFn: () =>
      api<MagicLightConnectionStatus>('/studio/magiclight?includeConfig=1'),
    refetchInterval: 60000,
  });

  const clonesQuery = useQuery({
    queryKey: ['studio-clones', product],
    queryFn: () =>
      api<StudioCloneRun[]>(
        `/studio/clones?${new URLSearchParams({ product })}`,
      ),
    enabled: Boolean(product),
    refetchInterval: 10000,
  });

  const runs = useMemo(() => clonesQuery.data ?? [], [clonesQuery.data]);
  const activeRunId =
    selectedId && runs.some((item) => item.id === selectedId)
      ? selectedId
      : (runs[0]?.id ?? null);

  const detailQuery = useQuery({
    queryKey: ['studio-clone-detail', activeRunId],
    queryFn: () =>
      api<StudioCloneRun>(
        `/studio/clones/${encodeURIComponent(activeRunId!)}?sync=1`,
      ),
    enabled: mode === 'detail' && Boolean(activeRunId),
    refetchInterval: (query) => {
      const run = query.state.data;
      if (
        run &&
        (run.runStatus === 'parsing' || run.generationStatus === 'queued')
      ) {
        return 5000;
      }
      return 15000;
    },
  });

  const activeRun =
    detailQuery.data ?? runs.find((r) => r.id === activeRunId) ?? null;
  const mlConnected = mlStatus.data?.status === 'connected';
  const effectiveMode = mode === 'detail' && !runs.length ? 'create' : mode;

  return (
    <div className="min-w-0 space-y-3">
      <PageHeading
        title="爆款视频复刻"
        description="AI 拆解复刻和视频改编均支持导入 TikTok 链接或上传原片。成片自动存入当前产品的视频库。"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link
                to={
                  product
                    ? `/studio/videos?product=${product}`
                    : '/studio/videos'
                }
              >
                <Film className="h-3.5 w-3.5" />
                视频库
              </Link>
            </Button>
            {writable && (
              <Button
                size="sm"
                variant="outline"
                disabled={!product}
                onClick={() => {
                  if (effectiveMode !== 'remix') setMode('create');
                  requestAnimationFrame(() => {
                    const input = document.getElementById('tiktok-link');
                    input?.scrollIntoView({ block: 'center' });
                    input?.focus();
                  });
                }}
              >
                <Link2 />
                导入 TikTok
              </Button>
            )}
            {writable && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setMode('create')}
                disabled={!product}
              >
                <Plus className="h-3.5 w-3.5" />
                AI 拆解复刻
              </Button>
            )}
            {writable && (
              <Button
                size="sm"
                onClick={() => {
                  setReuse(undefined);
                  setMode('remix');
                }}
              >
                <Wand2 />
                视频改编
              </Button>
            )}
          </div>
        }
      />

      <MagicLightConnectionBar status={mlStatus.data} admin={admin} />

      {!product ? (
        <EmptyState
          title="请选择产品"
          description="请先在顶部产品切换器中选择目标产品（如 MagicTattoo）。"
        />
      ) : (
        <div className="grid min-h-[560px] gap-3 lg:grid-cols-[330px_minmax(0,1fr)]">
          {/* Left run history list */}
          <aside className="order-last flex flex-col overflow-hidden rounded-lg border bg-card lg:order-first">
            <div className="flex items-center justify-between border-b px-3 py-2.5">
              <h2 className="text-xs font-semibold text-foreground">
                复刻任务（{runs.length}）
              </h2>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => void clonesQuery.refetch()}
              >
                <RefreshCw className="h-3 w-3" />
                刷新
              </Button>
            </div>

            {clonesQuery.isPending && (
              <div className="p-4">
                <Loading />
              </div>
            )}
            {clonesQuery.error && (
              <div className="p-3">
                <ErrorState
                  error={clonesQuery.error}
                  retry={() => void clonesQuery.refetch()}
                />
              </div>
            )}
            {clonesQuery.isSuccess && !runs.length && (
              <div className="p-6 text-center text-xs text-muted-foreground">
                暂无任务，上传参考视频开始创作。
              </div>
            )}
            {runs.length > 0 && (
              <ul className="max-h-96 divide-y overflow-y-auto lg:max-h-[760px]">
                {runs.map((run) => {
                  const selected =
                    effectiveMode === 'detail' && run.id === activeRunId;
                  const badge = runBadge(run);
                  return (
                    <li key={run.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(run.id);
                          setMode('detail');
                        }}
                        className={`block w-full border-l-2 px-3 py-2.5 text-left transition-colors ${
                          selected
                            ? 'border-l-primary bg-primary/[0.05]'
                            : 'border-l-transparent hover:bg-muted/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-1 text-[13px] font-medium text-foreground">
                            {run.title || run.productName || '爆款复刻任务'}
                          </span>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                          <span>
                            {run.trimStartSec}s–{run.trimEndSec}s
                          </span>
                          <span>·</span>
                          <span>
                            {run.remoteTaskId.startsWith('v2v:')
                              ? '视频改编'
                              : run.language}
                          </span>
                          {run.generationModel && (
                            <>
                              <span>·</span>
                              <span>{run.generationModel}</span>
                            </>
                          )}
                          <span className="ml-auto">
                            {dateTime(run.createdAt)}
                          </span>
                        </div>
                        {(run.videoId || run.promotedTemplateId) && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {run.videoId && (
                              <Badge variant="success" className="text-[10px]">
                                已入视频库
                              </Badge>
                            )}
                            {run.promotedTemplateId && (
                              <Badge variant="info" className="text-[10px]">
                                已沉淀模板
                              </Badge>
                            )}
                          </div>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          {/* Right workspace */}
          <div className="min-w-0">
            {effectiveMode === 'remix' && writable ? (
              <RemixEditor
                key={`${product}-${reuse?.id ?? 'new'}`}
                product={product}
                connected={mlConnected}
                reuse={reuse?.product === product ? reuse : undefined}
                onCreated={(created) => {
                  client.setQueryData<StudioCloneRun[]>(
                    ['studio-clones', product],
                    (old = []) => [
                      created,
                      ...old.filter((r) => r.id !== created.id),
                    ],
                  );
                  setSelectedId(created.id);
                  setMode('detail');
                  void client.invalidateQueries({
                    queryKey: ['studio-clones', product],
                  });
                }}
              />
            ) : effectiveMode === 'create' ? (
              <CreateCloneForm
                key={product}
                product={product}
                writable={writable}
                mlConnected={mlConnected}
                creditCost={mlStatus.data?.cloneConfig?.creditCost ?? 100}
                onCreated={(created) => {
                  setSelectedId(created.id);
                  setMode('detail');
                  void client.invalidateQueries({
                    queryKey: ['studio-clones', product],
                  });
                }}
              />
            ) : activeRun?.remoteTaskId.startsWith('v2v:') ? (
              <RemixDetail
                run={activeRun}
                writable={writable}
                reuse={() => {
                  setReuse(activeRun);
                  setMode('remix');
                }}
              />
            ) : activeRun ? (
              <CloneDetailWorkspace
                key={`${activeRun.id}-${activeRun.updatedAt}`}
                run={activeRun}
                writable={writable}
                mlStatus={mlStatus.data}
                onRefresh={() => {
                  void detailQuery.refetch();
                  void client.invalidateQueries({
                    queryKey: ['studio-clones', product],
                  });
                  void client.invalidateQueries({
                    queryKey: ['studio-videos'],
                  });
                }}
              />
            ) : (
              <div className="rounded-lg border bg-card p-6 text-center text-xs text-muted-foreground">
                选择左侧任务查看详情，或点击右上角「新建爆款复刻」。
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CreateCloneForm({
  product,
  writable,
  mlConnected,
  creditCost,
  onCreated,
}: {
  product: string;
  writable: boolean;
  mlConnected: boolean;
  creditCost: number;
  onCreated: (run: StudioCloneRun) => void;
}) {
  const videoInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const [sourceVideoUrl, setSourceVideoUrl] = useState('');
  const [trimStartSec, setTrimStartSec] = useState('0');
  const [trimEndSec, setTrimEndSec] = useState('15');
  const [durationSec, setDurationSec] = useState<number | undefined>(undefined);
  const [language, setLanguage] = useState('en');
  const [productName, setProductName] = useState(product);
  const [sellingPointsText, setSellingPointsText] = useState('');
  const [requirements, setRequirements] = useState('');
  const [productImages, setProductImages] = useState<StudioCloneProductImage[]>(
    [],
  );
  const [localRevision, setLocalRevision] = useState(0);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);

  const identify = useMutation({
    mutationFn: (imageUrl: string) =>
      post<{ productName: string; sellingPoints: string[] }>(
        '/studio/clones/identify-product',
        { imageUrl },
      ),
    onSuccess: (data) => {
      if (data.productName) setProductName(data.productName);
      if (data.sellingPoints.length) {
        setSellingPointsText(data.sellingPoints.join('\n'));
      }
      toast.success('已根据商品图自动填充产品名与卖点');
    },
  });

  const create = useMutation({
    mutationFn: () => {
      const sellingPoints = sellingPointsText
        .split(/\r?\n|,|，/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10);
      return post<StudioCloneRun>('/studio/clones', {
        product,
        sourceVideoUrl: sourceVideoUrl.trim(),
        trimStartSec: Number(trimStartSec) || 0,
        trimEndSec: Number(trimEndSec) || 15,
        ...(durationSec ? { durationSec } : {}),
        language,
        productName: productName.trim(),
        sellingPoints,
        requirements: requirements.trim(),
        productImages: productImages.map((img, idx) => ({
          ...img,
          index: idx + 1,
        })),
      });
    },
    onSuccess: (run) => {
      toast.success('已提交给 MagicLight 进行 AI 爆点拆解');
      onCreated(run);
    },
  });

  async function handleVideoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 60 * 1024 * 1024) {
      toast.error('上传视频不能超过 60 MB，建议先压缩到 720p / 60 秒内');
      return;
    }
    setLocalRevision((r) => r + 1);
    setUploadingVideo(true);
    try {
      const [metaDuration, uploaded] = await Promise.all([
        readLocalVideoDuration(file),
        uploadMediaFile(file),
      ]);
      setSourceVideoUrl(uploaded.url);
      if (metaDuration) {
        setDurationSec(metaDuration);
        setTrimStartSec('0');
        setTrimEndSec(
          String(Math.min(60, Math.max(1, Math.round(metaDuration * 10) / 10))),
        );
      }
      toast.success('参考视频已上传至 MagicLight 存储');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '视频上传失败');
    } finally {
      setUploadingVideo(false);
    }
  }

  async function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    const remaining = 9 - productImages.length;
    if (remaining <= 0) {
      toast.error('最多可上传 9 张商品/素材图片');
      return;
    }
    setUploadingImage(true);
    try {
      const added: StudioCloneProductImage[] = [];
      for (const file of files.slice(0, remaining)) {
        const uploaded = await uploadMediaFile(file);
        added.push({
          index: productImages.length + added.length + 1,
          url: uploaded.url,
          name: file.name.replace(/\.[^.]+$/, '').slice(0, 80) || '商品图',
        });
      }
      setProductImages((prev) => [...prev, ...added]);
      toast.success(`已上传 ${added.length} 张素材图`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '图片上传失败');
    } finally {
      setUploadingImage(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!sourceVideoUrl.trim() || create.isPending) return;
    create.mutate();
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <h2 className="text-sm font-semibold">新建爆款视频复刻</h2>
          <p className="text-xs text-muted-foreground">
            导入 TikTok 视频或上传本地原片，AI
            会自动拆解爆点、分镜框架、所需资产和生成提示词。
          </p>
        </div>
        <Badge variant="info">拆解消耗约 {creditCost} 积分</Badge>
      </div>

      {!mlConnected && (
        <p
          role="alert"
          className="rounded-md bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg"
        >
          请先在上方配置并连通 MagicLight 专属账号后，再上传视频并发起拆解。
        </p>
      )}

      {/* Step 1: Source video */}
      <div className="space-y-2.5 rounded-md border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            1. 爆款参考视频（≤ 60 秒 / 60 MB）
          </span>
          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            className="hidden"
            onChange={(e) => void handleVideoChange(e)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!writable || !mlConnected || uploadingVideo}
            onClick={() => videoInputRef.current?.click()}
          >
            {uploadingVideo ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {uploadingVideo ? '正在上传视频…' : '上传本地视频文件'}
          </Button>
        </div>

        {writable && (
          <TikTokImport
            key={localRevision}
            product={product}
            disabled={!mlConnected || uploadingVideo || create.isPending}
            onSelect={(clip) => {
              setSourceVideoUrl(clip?.url ?? '');
              setDurationSec(clip?.duration);
              setTrimStartSec('0');
              setTrimEndSec(String(clip?.duration ?? 15));
            }}
          />
        )}
        <label className="grid gap-1 text-xs">
          <span className="text-muted-foreground">
            或直接粘贴已上传的 MagicLight CDN 视频链接
          </span>
          <Input
            value={sourceVideoUrl}
            onChange={(e) => {
              setLocalRevision((r) => r + 1);
              setSourceVideoUrl(e.target.value);
            }}
            placeholder="https://cdn2-static.magiclight.ai/video-clone/..."
            required
            className="h-8 font-mono text-xs"
          />
        </label>

        {sourceVideoUrl && (
          <video
            src={sourceVideoUrl}
            controls
            className="max-h-52 w-full rounded-md bg-black object-contain"
          />
        )}

        <div className="grid grid-cols-3 gap-2">
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">截取起点（秒）</span>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={trimStartSec}
              onChange={(e) => setTrimStartSec(e.target.value)}
              className="h-8 text-xs tabular-nums"
            />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">截取终点（秒）</span>
            <Input
              type="number"
              min={1}
              max={60}
              step="0.01"
              value={trimEndSec}
              onChange={(e) => setTrimEndSec(e.target.value)}
              className="h-8 text-xs tabular-nums"
            />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">目标口播语言</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-8 rounded-md border border-input bg-card px-2 text-xs"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Step 2: Product assets & brief */}
      <div className="space-y-2.5 rounded-md border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">
            2. 复刻需求与产品素材（可选，最多 9 张图）
          </span>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            className="hidden"
            onChange={(e) => void handleImageChange(e)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!writable || !mlConnected || uploadingImage}
            onClick={() => imageInputRef.current?.click()}
          >
            {uploadingImage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5" />
            )}
            {uploadingImage ? '上传中…' : '上传商品 / 画面参考图'}
          </Button>
        </div>

        {productImages.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-3">
            {productImages.map((img, idx) => (
              <div
                key={img.url}
                className="flex items-center gap-2 rounded-md border bg-card p-1.5"
              >
                <img
                  src={img.url}
                  alt={img.name}
                  className="h-12 w-12 shrink-0 rounded object-cover"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <Input
                    value={img.name}
                    onChange={(e) =>
                      setProductImages((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, name: e.target.value } : item,
                        ),
                      )
                    }
                    className="h-6 px-1.5 text-[11px]"
                  />
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={identify.isPending}
                      onClick={() => identify.mutate(img.url)}
                      className="text-[11px] text-primary hover:underline"
                    >
                      AI 识图填卖点
                    </button>
                    <button
                      type="button"
                      aria-label="移除图片"
                      onClick={() =>
                        setProductImages((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
                      }
                      className="ml-auto text-muted-foreground hover:text-status-danger-fg"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="grid gap-1 text-xs">
            <span className="font-medium">产品 / 品牌名</span>
            <Input
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder="例如 MagicTattoo AI Tattoo Generator"
              maxLength={120}
              className="h-8 text-xs"
            />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="font-medium">核心卖点（每行一条）</span>
            <Textarea
              value={sellingPointsText}
              onChange={(e) => setSellingPointsText(e.target.value)}
              placeholder="秒级生成定制纹身图&#10;支持皮肤试戴预览"
              className="min-h-[68px] text-xs"
            />
          </label>
        </div>

        <label className="grid gap-1 text-xs">
          <span className="font-medium">复刻修改要求</span>
          <Textarea
            value={requirements}
            onChange={(e) => setRequirements(e.target.value)}
            placeholder="例如：保留原视频的前 3 秒反转钩子和快剪节奏，把主角展示的产品替换成 MagicTattoo 手机试戴纹身画面，整体风格偏欧美街头质感…"
            maxLength={1000}
            className="min-h-[76px] text-xs"
          />
        </label>
      </div>

      {(create.error || identify.error) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {create.error?.message || identify.error?.message}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={
            !writable ||
            !mlConnected ||
            !sourceVideoUrl.trim() ||
            create.isPending
          }
        >
          <Sparkles className="h-3.5 w-3.5" />
          {create.isPending ? '正在提交 AI 拆解…' : '开始 AI 拆解爆点与框架'}
        </Button>
      </div>
    </form>
  );
}

function CloneDetailWorkspace({
  run,
  writable,
  mlStatus,
  onRefresh,
}: {
  run: StudioCloneRun;
  writable: boolean;
  mlStatus?: MagicLightConnectionStatus;
  onRefresh: () => void;
}) {
  const models = mlStatus?.cloneConfig?.models?.length
    ? mlStatus.cloneConfig.models
    : FALLBACK_MODELS;
  const [draftResult, setDraftResult] = useState<StudioCloneResult | null>(
    run.analysisResult,
  );
  const [draftImages, setDraftImages] = useState<StudioCloneProductImage[]>(
    run.productImages,
  );
  const [dirty, setDirty] = useState(false);

  const [model, setModel] = useState(
    run.generationModel && models.some((m) => m.id === run.generationModel)
      ? run.generationModel
      : models[0]!.id,
  );
  const selectedModel = models.find((m) => m.id === model) ?? models[0]!;
  const [ratio, setRatio] = useState(
    run.generationRatio || run.analysisResult?.overview.aspectRatio || '9:16',
  );
  const [durationSec, setDurationSec] = useState<number>(() => {
    const target = Math.round(
      run.generationDurationSec ??
        run.analysisResult?.overview.durationSec ??
        10,
    );
    const closest = selectedModel.durations.reduce((prev, curr) =>
      Math.abs(curr - target) < Math.abs(prev - target) ? curr : prev,
    );
    return closest;
  });

  const addImageInputRef = useRef<HTMLInputElement>(null);
  const [uploadingAsset, setUploadingAsset] = useState(false);

  const saveScript = useMutation({
    mutationFn: () =>
      api<StudioCloneRun>(
        `/studio/clones/${encodeURIComponent(run.id)}/script`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            result: draftResult,
            productImages: draftImages.map((img, i) => ({
              ...img,
              index: i + 1,
            })),
          }),
        },
      ),
    onSuccess: () => {
      setDirty(false);
      toast.success('创意框架与镜头提示词已同步保存至 MagicLight');
      onRefresh();
    },
  });

  const generate = useMutation({
    mutationFn: async () => {
      if (dirty && draftResult) {
        await api(`/studio/clones/${encodeURIComponent(run.id)}/script`, {
          method: 'PATCH',
          body: JSON.stringify({
            result: draftResult,
            productImages: draftImages.map((img, i) => ({
              ...img,
              index: i + 1,
            })),
          }),
        });
        setDirty(false);
      }
      return post<StudioCloneRun>(
        `/studio/clones/${encodeURIComponent(run.id)}/generate`,
        {
          model,
          ratio: ratio === '16:9' ? '16:9' : '9:16',
          resolution: '720',
          durationSec,
        },
      );
    },
    onSuccess: () => {
      toast.success('已提交视频生成，后台 Worker 将自动追踪并 QA 入视频库');
      onRefresh();
    },
  });

  const promote = useMutation({
    mutationFn: () =>
      post<{ id: string }>(
        `/studio/clones/${encodeURIComponent(run.id)}/promote-template`,
        {},
      ),
    onSuccess: () => {
      toast.success('已沉淀为固定框架模板，可在「套路与模板」中复用');
      onRefresh();
    },
  });

  async function handleAddAssetImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadingAsset(true);
    try {
      const uploaded = await uploadMediaFile(file);
      setDraftImages((prev) => [
        ...prev,
        {
          index: prev.length + 1,
          url: uploaded.url,
          name: file.name.replace(/\.[^.]+$/, '').slice(0, 80) || '商品图',
        },
      ]);
      setDirty(true);
      toast.success('图片素材已上传，可绑定至下方资产位并保存');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '上传失败');
    } finally {
      setUploadingAsset(false);
    }
  }

  const badge = runBadge(run);
  const currentStep =
    run.runStatus === 'parsing'
      ? 1
      : run.generationStatus === 'idle'
        ? 2
        : run.generationStatus === 'queued'
          ? 3
          : run.promotedTemplateId
            ? 5
            : 4;

  const estimatedCredit =
    selectedModel.creditsByDuration?.[String(durationSec)];

  return (
    <div className="space-y-3">
      {/* Header + 5-step progress */}
      <section className="rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold break-all">
                {run.title || run.productName || '爆款复刻任务'}
              </h2>
              <Badge variant={badge.variant}>{badge.label}</Badge>
              <span className="font-mono text-[11px] text-muted-foreground">
                Task #{run.remoteTaskId}
              </span>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              片段 {run.trimStartSec}s – {run.trimEndSec}s · 语言 {run.language}{' '}
              · 创建于 {dateTime(run.createdAt)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onRefresh}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              同步状态
            </Button>
            {run.videoId && (
              <Button type="button" size="sm" variant="outline" asChild>
                <Link
                  to={`/studio/videos?product=${run.product}&video=${run.videoId}`}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  去视频库审核
                </Link>
              </Button>
            )}
            {run.analysisResult && writable && !run.promotedTemplateId && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={promote.isPending}
                onClick={() => promote.mutate()}
              >
                <Layers className="h-3.5 w-3.5" />
                {promote.isPending ? '沉淀中…' : '沉淀为固定模板'}
              </Button>
            )}
            {run.promotedTemplateId && (
              <Button type="button" size="sm" variant="outline" asChild>
                <Link to={`/studio/templates?product=${run.product}`}>
                  <Layers className="h-3.5 w-3.5" />
                  查看已沉淀模板
                </Link>
              </Button>
            )}
          </div>
        </div>

        {/* 5-step progress indicator */}
        <ol className="mt-3 grid grid-cols-2 gap-1.5 border-t pt-3 text-[11px] sm:grid-cols-5">
          {[
            '1. AI 拆解爆点',
            '2. 修改创意与分镜',
            '3. 生成成片',
            '4. 自动 QA 入库',
            '5. 沉淀模板',
          ].map((label, idx) => {
            const stepNum = idx + 1;
            const done = stepNum < currentStep;
            const active = stepNum === currentStep;
            return (
              <li
                key={label}
                className={`rounded-md px-2 py-1 text-center font-medium ${
                  done
                    ? 'bg-status-success-bg text-status-success-fg'
                    : active
                      ? 'bg-status-info-bg text-status-info-fg'
                      : 'bg-muted/50 text-muted-foreground'
                }`}
              >
                {label}
              </li>
            );
          })}
        </ol>
      </section>

      {/* Parsing status */}
      {run.runStatus === 'parsing' && (
        <section className="flex items-center gap-3 rounded-lg border bg-card p-4 text-xs">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          <div>
            <p className="font-medium text-foreground">
              MagicLight 正在拆解原视频的创意爆点、分镜框架与提示词…
            </p>
            <p className="mt-0.5 text-muted-foreground">
              当前阶段：{run.stage || 'reading'} · 页面每 5
              秒自动同步，关闭页面后 Worker 也会在后台持续跟进。
            </p>
          </div>
        </section>
      )}

      {run.runStatus === 'failed' && (
        <section className="rounded-lg border border-status-danger-fg/30 bg-status-danger-bg p-4 text-xs text-status-danger-fg">
          <p className="font-semibold">AI 拆解失败</p>
          <p className="mt-1">
            {run.errorMessage || '请检查参考视频格式后重新提交。'}
          </p>
        </section>
      )}

      {/* Output Video + Auto QC */}
      {(run.outputVideoUrl ||
        run.generationStatus === 'queued' ||
        run.generationStatus === 'failed') && (
        <section className="space-y-3 rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">成片预览与自动 QA</h3>
            {run.generationStatus === 'queued' && (
              <Badge variant="info">
                <Clock className="mr-0.5 h-3 w-3" />
                视频渲染中（自动同步）
              </Badge>
            )}
            {run.qcReport && (
              <Badge variant={run.qcReport.passed ? 'success' : 'warning'}>
                {run.qcReport.passed ? '自动 QA 通过' : '自动 QA 需人工核查'}
              </Badge>
            )}
          </div>

          {run.generationStatus === 'failed' && (
            <p className="rounded-md bg-status-danger-bg px-3 py-2 text-xs text-status-danger-fg">
              生成失败：
              {run.generationErrorMessage || '请调整参数或检查积分后重试。'}
            </p>
          )}

          {run.outputVideoUrl && (
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_280px]">
              <video
                src={run.outputVideoUrl}
                controls
                className="max-h-[420px] w-full rounded-md bg-black object-contain"
              />
              <div className="space-y-2.5">
                {run.qcReport && (
                  <div className="space-y-1.5 rounded-md border bg-muted/20 p-2.5 text-xs">
                    <p className="font-semibold">自动 QA 检查项</p>
                    {run.qcReport.checks.map((check) => (
                      <div key={check.key} className="flex items-start gap-1.5">
                        {check.passed ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-success-fg" />
                        ) : (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-warning-fg" />
                        )}
                        <div className="min-w-0">
                          <p className="font-medium">{check.label}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {check.detail}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <Button size="sm" asChild>
                    <a
                      href={run.outputVideoUrl}
                      target="_blank"
                      rel="noreferrer"
                      download
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载成片 MP4
                    </a>
                  </Button>
                  {run.videoId && (
                    <Button size="sm" variant="outline" asChild>
                      <Link
                        to={`/studio/videos?product=${run.product}&video=${run.videoId}`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        去视频库选用 & 回填发布数据
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Editable Creative Overview + Assets + Shots */}
      {draftResult && (
        <section className="space-y-4 rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <div>
              <h3 className="text-sm font-semibold">
                AI 拆解结果：爆点框架、资产位与逐镜头 Prompt
              </h3>
              <p className="text-xs text-muted-foreground">
                运营可直接修改复刻方案、替换图片资产和逐镜头提示词，保存后即可重新出片（自动生成新版本）。
              </p>
            </div>
            {writable && (
              <div className="flex items-center gap-2">
                {dirty && <Badge variant="warning">有未保存修改</Badge>}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!dirty || saveScript.isPending}
                  onClick={() => saveScript.mutate()}
                >
                  <Save className="h-3.5 w-3.5" />
                  {saveScript.isPending ? '保存中…' : '保存脚本修改'}
                </Button>
              </div>
            )}
          </div>

          {/* Overview */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs">
              <span className="font-medium">视频标题</span>
              <Input
                value={draftResult.overview.title}
                disabled={!writable}
                onChange={(e) => {
                  setDraftResult({
                    ...draftResult,
                    overview: {
                      ...draftResult.overview,
                      title: e.target.value,
                    },
                  });
                  setDirty(true);
                }}
                className="h-8 text-xs"
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="font-medium">视觉风格特点</span>
              <Input
                value={draftResult.overview.visualStyle ?? ''}
                disabled={!writable}
                onChange={(e) => {
                  setDraftResult({
                    ...draftResult,
                    overview: {
                      ...draftResult.overview,
                      visualStyle: e.target.value,
                    },
                  });
                  setDirty(true);
                }}
                className="h-8 text-xs"
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="font-medium">原片爆点与内容摘要</span>
              <Textarea
                value={draftResult.overview.originalSummary}
                disabled={!writable}
                onChange={(e) => {
                  setDraftResult({
                    ...draftResult,
                    overview: {
                      ...draftResult.overview,
                      originalSummary: e.target.value,
                    },
                  });
                  setDirty(true);
                }}
                className="min-h-[72px] text-xs"
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="font-medium">本次复刻改编方案</span>
              <Textarea
                value={draftResult.overview.adaptationPlan}
                disabled={!writable}
                onChange={(e) => {
                  setDraftResult({
                    ...draftResult,
                    overview: {
                      ...draftResult.overview,
                      adaptationPlan: e.target.value,
                    },
                  });
                  setDirty(true);
                }}
                className="min-h-[72px] text-xs"
              />
            </label>
          </div>

          {/* Assets */}
          <div className="space-y-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold">
                资产清单（{draftResult.assets.length} 个资产位 · 已上传{' '}
                {draftImages.length} 张素材图）
              </h4>
              {writable && (
                <>
                  <input
                    ref={addImageInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => void handleAddAssetImage(e)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={uploadingAsset || draftImages.length >= 9}
                    onClick={() => addImageInputRef.current?.click()}
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    {uploadingAsset ? '上传中…' : '补充素材图'}
                  </Button>
                </>
              )}
            </div>

            {draftResult.assets.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2">
                {draftResult.assets.map((asset, idx) => (
                  <div
                    key={asset.key}
                    className="space-y-1.5 rounded-md border bg-muted/20 p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-medium">
                        @{asset.key} · {asset.label}
                      </span>
                      <Badge
                        variant={
                          asset.status === 'provided' ? 'success' : 'warning'
                        }
                      >
                        {asset.status === 'provided'
                          ? '已绑素材图'
                          : '待补/AI 生成'}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {asset.description}（用于镜头{' '}
                      {asset.usedInShots.join(', ')}）
                    </p>
                    {writable && draftImages.length > 0 && (
                      <select
                        value={
                          asset.status === 'provided' &&
                          asset.providedImageIndex != null
                            ? String(asset.providedImageIndex)
                            : ''
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraftResult({
                            ...draftResult,
                            assets: draftResult.assets.map((item, i) =>
                              i === idx
                                ? val
                                  ? {
                                      ...item,
                                      status: 'provided',
                                      providedImageIndex: Number(val),
                                    }
                                  : {
                                      ...item,
                                      status: 'placeholder',
                                      providedImageIndex: null,
                                    }
                                : item,
                            ),
                          });
                          setDirty(true);
                        }}
                        className="h-7 w-full rounded-md border border-input bg-card px-2 text-[11px]"
                      >
                        <option value="">不绑定图片（由模型自动生成）</option>
                        {draftImages.map((img, i) => (
                          <option key={img.url} value={String(i + 1)}>
                            绑定图片 #{i + 1}：{img.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Shots */}
          <div className="space-y-2 border-t pt-3">
            <h4 className="text-xs font-semibold">
              分镜与执行提示词（共 {draftResult.shots.length} 镜）
            </h4>
            <div className="space-y-2.5">
              {draftResult.shots.map((shot, idx) => (
                <div
                  key={shot.index}
                  className="space-y-2 rounded-md border bg-muted/15 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <Badge variant="info">镜头 {shot.index}</Badge>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {shot.startSec}s – {shot.endSec}s
                      </span>
                      {shot.shotType && (
                        <Badge variant="neutral">{shot.shotType}</Badge>
                      )}
                    </div>
                    {shot.assets.length > 0 && (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        引用：{shot.assets.map((a) => `@${a}`).join(' ')}
                      </span>
                    )}
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs">
                      <span className="text-muted-foreground">画面描述</span>
                      <Textarea
                        value={shot.description}
                        disabled={!writable}
                        onChange={(e) => {
                          setDraftResult({
                            ...draftResult,
                            shots: draftResult.shots.map((s, i) =>
                              i === idx
                                ? { ...s, description: e.target.value }
                                : s,
                            ),
                          });
                          setDirty(true);
                        }}
                        className="min-h-[64px] bg-card text-xs"
                      />
                    </label>
                    <label className="grid gap-1 text-xs">
                      <span className="text-muted-foreground">口播台词</span>
                      <Textarea
                        value={shot.voiceover?.text ?? ''}
                        disabled={!writable}
                        onChange={(e) => {
                          setDraftResult({
                            ...draftResult,
                            shots: draftResult.shots.map((s, i) =>
                              i === idx
                                ? {
                                    ...s,
                                    voiceover: {
                                      ...s.voiceover,
                                      text: e.target.value,
                                    },
                                  }
                                : s,
                            ),
                          });
                          setDirty(true);
                        }}
                        className="min-h-[64px] bg-card text-xs"
                      />
                    </label>
                  </div>

                  <label className="grid gap-1 text-xs">
                    <span className="text-muted-foreground">
                      生成 Prompt（传给视频模型的最终提示词）
                    </span>
                    <Textarea
                      value={shot.prompt}
                      disabled={!writable}
                      onChange={(e) => {
                        setDraftResult({
                          ...draftResult,
                          shots: draftResult.shots.map((s, i) =>
                            i === idx ? { ...s, prompt: e.target.value } : s,
                          ),
                        });
                        setDirty(true);
                      }}
                      className="min-h-[64px] bg-card font-mono text-xs"
                    />
                  </label>
                </div>
              ))}
            </div>
          </div>

          {/* Generate panel */}
          {writable && (
            <div className="space-y-2.5 border-t pt-3">
              <h4 className="text-xs font-semibold">生成成片配置</h4>
              <div className="grid gap-2 sm:grid-cols-4">
                <label className="grid gap-1 text-xs sm:col-span-2">
                  <span className="text-muted-foreground">视频模型</span>
                  <select
                    value={model}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setModel(nextId);
                      const nextModel = models.find((m) => m.id === nextId);
                      if (
                        nextModel &&
                        !nextModel.durations.includes(durationSec)
                      ) {
                        setDurationSec(nextModel.durations[0] ?? 10);
                      }
                    }}
                    className="h-8 rounded-md border border-input bg-card px-2 text-xs"
                  >
                    {models.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs">
                  <span className="text-muted-foreground">画幅比例</span>
                  <select
                    value={ratio}
                    onChange={(e) => setRatio(e.target.value)}
                    className="h-8 rounded-md border border-input bg-card px-2 text-xs"
                  >
                    <option value="9:16">9:16（竖屏短视频）</option>
                    <option value="16:9">16:9（横屏）</option>
                  </select>
                </label>
                <label className="grid gap-1 text-xs">
                  <span className="text-muted-foreground">成片时长</span>
                  <select
                    value={String(durationSec)}
                    onChange={(e) => setDurationSec(Number(e.target.value))}
                    className="h-8 rounded-md border border-input bg-card px-2 text-xs tabular-nums"
                  >
                    {selectedModel.durations.map((sec) => (
                      <option key={sec} value={String(sec)}>
                        {sec} 秒
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {(saveScript.error || generate.error || promote.error) && (
                <p role="alert" className="text-xs text-status-danger-fg">
                  {saveScript.error?.message ||
                    generate.error?.message ||
                    promote.error?.message}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground tabular-nums">
                  {estimatedCredit != null
                    ? `本次生成预计消耗 ${estimatedCredit.toLocaleString()} 积分 · 720p`
                    : '成片完成后将自动执行 QA 并写入「视频库」待审核'}
                </p>
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    generate.isPending || run.generationStatus === 'queued'
                  }
                  onClick={() => generate.mutate()}
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {generate.isPending
                    ? '正在提交生成…'
                    : run.generationStatus === 'queued'
                      ? '视频生成中…'
                      : run.outputVideoUrl
                        ? '按当前脚本重新生成成片'
                        : '一键生成成片'}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
