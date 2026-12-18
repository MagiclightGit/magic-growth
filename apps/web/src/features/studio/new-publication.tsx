import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  studioMediaLink,
  studioOriginLabels,
  type StudioVideo,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog';
import { api, post } from '@/lib/api';
import { ProductName } from '@/features/products/product-context';
import { SocialPublishingPanel } from './social-publishing-panel';

const sources = [
  ['local', '本地上传'],
  ['library', '视频库'],
  ['link', '视频链接'],
] as const;
type Source = (typeof sources)[number][0];
type Props = { product: string; onQueued: () => void };

async function upload(product: string, file: File) {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const { url } = await api<{ url: string }>(
    `/studio/videos/upload?${new URLSearchParams({ product, ext })}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    },
  );
  if (!studioMediaLink.safeParse(url).success)
    throw new Error('存储未返回有效的 HTTPS 文件地址');
  return url;
}

function publishable(v: StudioVideo, product: string) {
  return (
    v.product === product &&
    v.currentRevision?.mediaUrl?.startsWith('https://') &&
    v.productionState === 'ready' &&
    !v.factStale &&
    v.editorialStatus !== 'rejected' &&
    v.qcReport?.passed !== false
  );
}

export function NewPublication({ product, onQueued }: Props) {
  const [params, setParams] = useSearchParams();
  const videoId = params.get('video');
  const detail = useQuery({
    queryKey: ['studio-video', videoId],
    queryFn: () =>
      api<StudioVideo>(`/studio/videos/${encodeURIComponent(videoId!)}`),
    enabled: Boolean(videoId),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const [open, setOpen] = useState(false);
  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next && videoId) {
      const copy = new URLSearchParams(params);
      copy.delete('video');
      setParams(copy, { replace: true });
    }
  }
  return (
    <Dialog open={open || Boolean(videoId)} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus />
          新建发布
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92svh] overflow-y-auto p-4 sm:max-w-3xl sm:p-6">
        <DialogHeader>
          <DialogTitle>新建发布</DialogTitle>
          <DialogDescription>
            <ProductName id={product} /> ·
            新视频先存入该产品的视频库，确认提交后才会发布。
          </DialogDescription>
        </DialogHeader>
        {videoId && (detail.isPending || detail.isFetching) ? (
          <p>正在加载成片…</p>
        ) : videoId &&
          (detail.error ||
            !detail.data ||
            !publishable(detail.data, product)) ? (
          <p role="alert" className="text-sm text-status-warning-fg">
            {detail.error?.message ||
              '当前成片暂不可发布，请检查产品、视频状态和 QA 结果。'}
          </p>
        ) : (
          <Composer
            initialVideo={videoId ? detail.data : undefined}
            product={product}
            onQueued={() => {
              changeOpen(false);
              onQueued();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Composer({
  product,
  onQueued,
  initialVideo,
}: Props & { initialVideo?: StudioVideo }) {
  const client = useQueryClient();
  const [source, setSource] = useState<Source>(
    initialVideo ? 'library' : 'local',
  );
  const [video, setVideo] = useState<StudioVideo | undefined>(initialVideo);
  const [file, setFile] = useState<File>();
  const [localUrl, setLocalUrl] = useState('');
  const [link, setLink] = useState('');
  const [title, setTitle] = useState('');
  const [cover, setCover] = useState<string | null>(
    initialVideo?.currentRevision?.coverUrl ?? null,
  );
  const [duration, setDuration] = useState<number>();
  const [previewError, setPreviewError] = useState(false);
  useEffect(() => {
    if (localUrl) return () => URL.revokeObjectURL(localUrl);
  }, [localUrl]);
  const library = useQuery({
    queryKey: ['studio-videos', product, 'all', 'all'],
    enabled: source === 'library' && !video,
    queryFn: () =>
      api<StudioVideo[]>(
        `/studio/videos?product=${product}&status=all&origin=all`,
      ),
  });
  const options = library.data?.filter((v) => publishable(v, product));
  const save = useMutation({
    mutationFn: async () => {
      const mediaUrl =
        source === 'local' && file ? await upload(product, file) : link.trim();
      return post<StudioVideo>('/studio/videos/import', {
        product,
        title: title.trim(),
        mediaUrl,
        coverUrl: cover ?? undefined,
        durationSec: duration,
      });
    },
    onSuccess: (saved) => {
      setVideo(saved);
      setFile(undefined);
      setLocalUrl('');
      setPreviewError(false);
      void client.invalidateQueries({ queryKey: ['studio-videos', product] });
      void client.invalidateQueries({ queryKey: ['studio-summary', product] });
      toast.success('成片已入库，请选择发布账号');
    },
    onError: (e) => toast.error(e.message),
  });
  const picture = useMutation({
    mutationFn: (image: File) => upload(product, image),
    onSuccess: setCover,
    onError: (e) => toast.error(e.message),
  });
  const busy = save.isPending || picture.isPending;
  const preview =
    video?.currentRevision?.mediaUrl ||
    (source === 'local'
      ? localUrl
      : source === 'link' && studioMediaLink.safeParse(link.trim()).success
        ? link.trim()
        : '');
  function reset(next: Source) {
    setSource(next);
    setVideo(undefined);
    setFile(undefined);
    setLocalUrl('');
    setLink('');
    setTitle('');
    setCover(null);
    setDuration(undefined);
    setPreviewError(false);
  }
  return (
    <div className="min-w-0 space-y-3 text-sm">
      {!video && (
        <div className="flex gap-4 border-b">
          {sources.map(([key, label]) => (
            <button
              key={key}
              disabled={busy}
              aria-pressed={source === key}
              className={`border-b-2 pb-2 ${source === key ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground'}`}
              onClick={() => {
                if (key !== source) reset(key);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div
        className={
          video
            ? 'grid min-w-0 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'
            : ''
        }
      >
        <div className="min-w-0 space-y-3">
          {video ? (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">
                {video.title} · v{video.currentRevision?.version}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => reset(source)}
              >
                重新选片
              </Button>
            </div>
          ) : source === 'library' ? (
            library.error ? (
              <p className="text-destructive">{library.error.message}</p>
            ) : (
              <select
                aria-label="选择视频"
                className="h-8 w-full rounded-md border bg-card px-2"
                value=""
                onChange={(e) => {
                  const item = options?.find((v) => v.id === e.target.value);
                  setVideo(item);
                  setCover(item?.currentRevision?.coverUrl ?? null);
                }}
              >
                <option value="">
                  {library.isLoading
                    ? '加载中…'
                    : options?.length
                      ? '选择已入库的成片'
                      : '暂无可发布成片'}
                </option>
                {options?.map((v) => (
                  <option key={v.id} value={v.id}>
                    {studioOriginLabels[v.origin]} · {v.title} ·{' '}
                    {v.createdAt.slice(0, 10)}
                  </option>
                ))}
              </select>
            )
          ) : source === 'local' ? (
            <>
              <Input
                type="file"
                aria-label="上传本地视频"
                accept=".mp4,.mov,.webm,.m4v"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  reset('local');
                  if (
                    !/\.(mp4|mov|webm|m4v)$/i.test(f.name) ||
                    !f.size ||
                    f.size > 60 * 1024 * 1024
                  ) {
                    e.target.value = '';
                    toast.error(
                      '请选择 60 MB 以内的 MP4、MOV、WebM 或 M4V 视频',
                    );
                    return;
                  }
                  setFile(f);
                  setLocalUrl(URL.createObjectURL(f));
                  setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 100));
                }}
              />
              <p className="text-xs text-muted-foreground">
                MP4、MOV、WebM、M4V，最大 60 MB。上传需已连接 MagicLight 存储。
              </p>
            </>
          ) : (
            <>
              <Input
                aria-label="视频直链"
                type="url"
                disabled={busy}
                value={link}
                placeholder="https://…"
                onChange={(e) => {
                  setLink(e.target.value);
                  setPreviewError(false);
                  setDuration(undefined);
                }}
              />
              <p className="text-xs text-muted-foreground">
                仅保存公开 HTTPS
                视频直链，请确保发布时仍可访问，不要使用网页或临时链接。
              </p>
            </>
          )}
          {!video && source !== 'library' && (
            <Input
              aria-label="视频名称（仅内部使用）"
              placeholder="视频名称（仅内部使用）"
              value={title}
              maxLength={100}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
          {preview && (
            <>
              <video
                key={preview}
                className="max-h-64 w-full rounded-md bg-muted"
                controls
                playsInline
                preload="metadata"
                poster={cover ?? undefined}
                src={preview}
                onLoadedMetadata={(e) => {
                  const seconds = Math.ceil(e.currentTarget.duration);
                  setDuration(
                    seconds > 0 && seconds <= 86400 ? seconds : undefined,
                  );
                  setPreviewError(false);
                }}
                onError={() => setPreviewError(true)}
              />
              {previewError && (
                <p className="text-xs text-destructive">
                  预览失败，请检查视频格式或地址。
                </p>
              )}
              <label className="block space-y-1 text-xs">
                自定义封面（可选，最大 10 MB）
                <Input
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    if (
                      !/\.(png|jpe?g|webp)$/i.test(f.name) ||
                      !f.size ||
                      f.size > 10 * 1024 * 1024
                    ) {
                      toast.error('请选择 10 MB 以内的 PNG、JPEG 或 WebP 图片');
                      return;
                    }
                    picture.mutate(f);
                  }}
                />
              </label>
              {picture.isPending && <p>封面上传中…</p>}
              {cover && (
                <div className="flex items-center gap-2">
                  <img
                    className="size-14 rounded object-contain"
                    src={cover}
                    alt="当前封面"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setCover(null)}
                  >
                    移除封面
                  </Button>
                </div>
              )}
            </>
          )}
          {!video && source !== 'library' && (
            <Button
              disabled={busy || !preview || !title.trim() || previewError}
              onClick={() => save.mutate()}
            >
              {save.isPending ? '正在入库…' : '保存到视频库并继续'}
            </Button>
          )}
        </div>
        {video && (
          <SocialPublishingPanel
            product={product}
            video={video}
            writable
            coverUrl={cover}
            busy={busy}
            onQueued={onQueued}
          />
        )}
      </div>
    </div>
  );
}
