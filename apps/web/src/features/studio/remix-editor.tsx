import { VideoComparison } from './video-comparison';
import { TikTokImport } from './tiktok-import';
import { useRef, useState } from 'react';
import { RemixReferences, ReferenceList } from './remix-references';
import { CloneLinks } from './clone-links';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Copy, Undo2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  remixDurations,
  remixIssue,
  remixReferenceIssue,
  remixTokens,
  type RemixReference,
  videoRemixInput,
  type RemixConfig,
  type StudioCloneRun,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { ErrorState, Loading } from '@/components/page-state';
import { api, post } from '@/lib/api';

const ideas = [
  [
    '保留运镜',
    '保留原片的主体、镜头运动、动作节奏和构图。把背景换成柔和的浅灰摄影棚，使用自然侧光。主体轮廓与颜色保持一致，不添加文字。',
  ],
  [
    '突出产品',
    '保留原片的使用动作和场景。开头用产品特写吸引注意，中段跟随手部展示使用过程，结尾停留在使用后的效果。保持包装、比例与标识不变。',
  ],
  [
    '切换风格',
    '保持原片的动作轨迹和镜头顺序，将画面转换为手绘水彩风格，使用暖色纸张纹理与柔和阴影。镜头之间色调一致，避免闪烁。',
  ],
  [
    '强化开场',
    '将原片中最直观的效果提前到第一秒，再用流畅的近景动作展示过程，结尾与开场自然衔接。保留主体细节，不额外添加字幕。',
  ],
] as const;
const select = 'mt-1 h-8 w-full min-w-0 rounded-md border bg-card px-2 text-sm';
type Source = {
  url: string;
  duration: number;
  size?: number;
  width?: number;
  height?: number;
};
type Props = {
  product: string;
  connected: boolean;
  reuse?: StudioCloneRun;
  onCreated: (run: StudioCloneRun) => void;
};
function inspect(file: File) {
  return new Promise<{ duration: number; width: number; height: number }>(
    (resolve, reject) => {
      const video = document.createElement('video');
      const url = URL.createObjectURL(file);
      const timeout = setTimeout(fail, 15000);
      function cleanup() {
        clearTimeout(timeout);
        URL.revokeObjectURL(url);
      }
      function fail() {
        cleanup();
        reject(new Error('无法读取视频，请转码为 MP4 后再试'));
      }
      video.preload = 'metadata';
      video.onerror = fail;
      video.onloadedmetadata = () => {
        if (
          !video.videoWidth ||
          !video.videoHeight ||
          !Number.isFinite(video.duration) ||
          video.duration <= 0
        )
          return fail();
        cleanup();
        resolve({
          duration: Math.round(video.duration * 10) / 10,
          width: video.videoWidth,
          height: video.videoHeight,
        });
      };
      video.src = url;
    },
  );
}
export function RemixEditor(props: Props) {
  const config = useQuery({
    queryKey: ['remix-config', props.product],
    queryFn: () =>
      api<RemixConfig>(`/studio/remix/config?product=${props.product}`),
    enabled: props.connected,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <section className="min-w-0 space-y-4 rounded-lg border bg-card p-4 text-sm">
      <header>
        <h2 className="flex items-center gap-2 font-semibold">
          <Wand2 className="size-4 text-primary" />
          视频改编 <Badge variant="info">Video to Video</Badge>
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          直接使用原片和提示词生成新视频，不拆分镜。适合调整场景、运镜或质感。
        </p>
      </header>
      {!props.connected ? (
        <p>请先由管理员连接 MagicLight 专属账号。</p>
      ) : config.error ? (
        <ErrorState error={config.error} retry={() => void config.refetch()} />
      ) : !config.data ? (
        <Loading />
      ) : !config.data.models.length ? (
        <p>当前工具箱没有开放视频改编模型。</p>
      ) : (
        <Editor {...props} config={config.data} />
      )}
    </section>
  );
}
function Editor({
  product,
  config,
  reuse,
  onCreated,
}: Props & { config: RemixConfig }) {
  const [localRevision, setLocalRevision] = useState(0);
  const [requestId] = useState(() => crypto.randomUUID());
  const [source, setSource] = useState<Source | undefined>(
    reuse?.durationSec
      ? { url: reuse.sourceVideoUrl, duration: reuse.durationSec }
      : undefined,
  );
  const [title, setTitle] = useState(reuse?.title ?? '');
  const [prompt, setPrompt] = useState(reuse?.requirements ?? '');
  const [references, setReferences] = useState<RemixReference[]>(
    reuse?.remixReferences ?? [],
  );
  const [adding, setAdding] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [showMentions, setShowMentions] = useState(false);
  const [undo, setUndo] = useState<string>();
  const [modelId, setModel] = useState(reuse?.generationModel);
  const model =
    config.models.find((m) => m.modelId === modelId) ?? config.models[0]!;
  const [ratio, setRatio] = useState(reuse?.generationRatio);
  const [resolution, setResolution] = useState(reuse?.generationResolution);
  const [seconds, setSeconds] = useState(reuse?.generationDurationSec);
  const out = model.output;
  const v = model.references.video;
  const definition =
    resolution && out.resolutions.includes(resolution)
      ? resolution
      : out.defaultResolution;
  const ratios = out.ratios.length ? out.ratios : ['auto'];
  const aspect =
    ratio && ratios.includes(ratio) ? ratio : out.defaultRatio || 'auto';
  const times = remixDurations(
    model,
    definition,
    source?.duration ?? 0,
    references,
  );
  function mention(token: string) {
    setShowMentions(false);
    const el = editor.current;
    if (!el) return;
    const prefix =
      prompt.slice(0, el.selectionStart).replace(/@$/, '') + token + ' ';
    const next = prefix + prompt.slice(el.selectionEnd);
    if (next.length > model.prompt.maxLength)
      return toast.error('提示词过长，请先精简');
    setPrompt(next);
    setUndo(undefined);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(prefix.length, prefix.length);
    });
  }
  function remove(index: number) {
    const before = remixTokens(references);
    const remaining = references.filter((_, i) => i !== index);
    const after = remixTokens(remaining);
    const updated = prompt.replace(/@(image|video|audio)\d+\b/gi, (token) => {
      const i = before.indexOf(token.toLowerCase());
      return i === index ? '' : i > index ? after[i - 1]! : token;
    });
    if (
      updated !== prompt &&
      !window.confirm(
        '删除素材会移除提示词中对应的引用并更新其他编号，确认删除？',
      )
    )
      return;
    setReferences(remaining);
    setPrompt(updated);
    setUndo(undefined);
  }
  const duration =
    seconds && times.includes(seconds)
      ? seconds
      : times.includes(out.defaultDuration)
        ? out.defaultDuration
        : times[0];
  const maxMB = Math.min(60, v.maxSizeBytes / 1048576);
  const extensions = v.extensions.filter((x) =>
    ['mp4', 'mov', 'webm', 'm4v'].includes(x),
  );
  function mediaIssue(s: Omit<Source, 'url'>) {
    if (s.size && s.size > maxMB * 1048576)
      return `文件超过 ${maxMB} MB，请先压缩`;
    if (
      s.duration < (v.minDuration ?? 0) ||
      s.duration > Math.min(v.maxDuration ?? 300, v.maxTotalDuration ?? 300)
    )
      return '原片时长不符，请先裁剪或更换模型';
    if (s.width && s.height) {
      const w = s.width,
        h = s.height;
      if (
        Math.min(w, h) < (v.minSide ?? 0) ||
        Math.max(w, h) > (v.maxSide ?? Infinity) ||
        w * h < (v.minPixels ?? 0) ||
        w * h > (v.maxPixels ?? Infinity) ||
        w / h < (v.minRatio ?? 0) ||
        w / h > (v.maxRatio ?? Infinity) ||
        (w === h && v.allowSquare === false)
      )
        return `当前模型不支持 ${w} × ${h}，请调整尺寸或切换模型`;
    }
  }
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (!extensions.includes(ext))
        throw new Error('请选择当前模型支持的视频格式');
      const meta = { ...(await inspect(file)), size: file.size };
      const problem = mediaIssue(meta);
      if (problem) throw new Error(problem);
      const { url } = await api<{ url: string }>(
        `/studio/videos/upload?purpose=remix&product=${product}&ext=${ext}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
        },
      );
      return { ...meta, url };
    },
    onSuccess: (data, file) => {
      setSource(data);
      if (!title.trim())
        setTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 100));
    },
  });
  const input = videoRemixInput.safeParse({
    requestId,
    product,
    schemaVersion: config.schemaVersion,
    title,
    sourceVideoUrl: source?.url,
    references,
    durationSec: source?.duration,
    prompt,
    model: model.modelId,
    ratio: aspect,
    resolution: definition,
    seconds: duration,
  });
  const issue =
    remixReferenceIssue(model, references, source?.duration ?? 0, prompt) ||
    (!times.length && '输入总时长过长，请缩短视频或减少参考素材') ||
    (source && mediaIssue(source)) ||
    (input.success
      ? remixIssue(config, input.data)
      : source && title.trim() && prompt.trim()
        ? '请检查素材地址、提示词长度和输出参数'
        : undefined);
  const submit = useMutation({
    mutationFn: () => post<StudioCloneRun>('/studio/remix', input.data),
    onSuccess: onCreated,
    retry: false,
  });
  const busy = submit.isPending || upload.isPending || adding;
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 space-y-2">
          <TikTokImport
            key={localRevision}
            product={product}
            disabled={busy}
            maxSeconds={Math.min(
              60,
              v.maxDuration ?? 60,
              v.maxTotalDuration ?? 60,
            )}
            onSelect={(clip) => {
              setSource(clip);
              upload.reset();
              if (clip && !title.trim())
                setTitle(`TikTok 改编 · ${clip.duration} 秒`);
            }}
          />
          <label className="block space-y-2 font-medium">
            或上传本地原片
            <Input
              type="file"
              accept={extensions.map((x) => '.' + x).join(',')}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) {
                  setSource(undefined);
                  setLocalRevision((r) => r + 1);
                  upload.mutate(f);
                }
              }}
            />
          </label>
          <p className="text-xs leading-5 text-muted-foreground">
            {extensions.join(' / ').toUpperCase()} · ≤ {maxMB} MB ·{' '}
            {v.minDuration ?? 0}–
            {Math.min(v.maxDuration ?? 300, v.maxTotalDuration ?? 300)} 秒{' '}
            {v.minFps ? `· ${v.minFps}–${v.maxFps ?? '不限'} fps` : ''}
          </p>
          {upload.isPending && <p>正在检查并上传原片…</p>}
          {upload.error && (
            <p className="text-xs text-destructive">{upload.error.message}</p>
          )}
          {source && (
            <>
              <video
                controls
                playsInline
                preload="metadata"
                className="max-h-64 w-full rounded-md bg-muted"
                src={source.url}
              />
              <p className="text-xs text-muted-foreground">
                原片 {source.duration} 秒{' '}
                {source.width && `· ${source.width} × ${source.height}`}
              </p>
            </>
          )}
          <label className="block space-y-1">
            成片名称
            <Input
              value={title}
              maxLength={100}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="用于任务列表和视频库"
            />
          </label>
        </div>
        <div className="min-w-0 space-y-2">
          <RemixReferences
            product={product}
            model={model}
            items={references}
            onChange={setReferences}
            onBusy={setAdding}
            seconds={source?.duration ?? 0}
            remove={remove}
            mention={mention}
            disabled={busy}
          />
          <div className="flex justify-between gap-2">
            <label htmlFor="remix-prompt" className="font-medium">
              改编提示词（必填）
            </label>
            <span className="text-xs text-muted-foreground">
              {prompt.length} / {model.prompt.maxLength}
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {ideas.map(([label, text]) => (
              <Button
                size="xs"
                variant="outline"
                key={label}
                onClick={() => {
                  setUndo(prompt);
                  setPrompt([prompt, text].filter(Boolean).join('\n'));
                }}
              >
                {label}
              </Button>
            ))}
            {undo !== undefined && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setPrompt(undo);
                  setUndo(undefined);
                }}
              >
                <Undo2 />
                撤销
              </Button>
            )}
          </div>
          <Textarea
            id="remix-prompt"
            ref={editor}
            className="min-h-40"
            value={prompt}
            maxLength={model.prompt.maxLength}
            onChange={(e) => {
              setPrompt(e.target.value);
              setShowMentions(
                e.target.value[e.target.selectionStart - 1] === '@',
              );
              setUndo(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowMentions(false);
            }}
            placeholder="输入 @ 引用素材，例如：保留 @video1 的运镜，将图案替换成 @image1。"
          />
          {showMentions && (
            <div
              className="flex max-h-28 flex-wrap gap-1 overflow-auto rounded-md border p-1"
              aria-label="引用素材"
            >
              {['@video1', ...remixTokens(references)].map((token) => (
                <Button
                  key={token}
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => mention(token)}
                >
                  {token}
                </Button>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            示例会追加到已有文字之后。建议一次只改变一个重点，方便对比效果。
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 border-t pt-3 text-xs md:grid-cols-4">
        <label>
          生成模型
          <select
            className={select}
            value={model.modelId}
            onChange={(e) => {
              setModel(e.target.value);
              setRatio(undefined);
              setResolution(undefined);
              setSeconds(undefined);
            }}
          >
            {config.models.map((m) => (
              <option key={m.modelId} value={m.modelId}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          画幅
          <select
            className={select}
            value={aspect}
            disabled={ratios.length === 1}
            onChange={(e) => setRatio(e.target.value)}
          >
            {ratios.map((r) => (
              <option key={r} value={r}>
                {r === 'auto' ? '模型自动' : r}
              </option>
            ))}
          </select>
        </label>
        <label>
          分辨率
          <select
            className={select}
            value={definition}
            onChange={(e) => setResolution(e.target.value)}
          >
            {out.resolutions.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          成片时长
          <select
            className={select}
            value={duration}
            disabled={times.length === 1}
            onChange={(e) => setSeconds(Number(e.target.value))}
          >
            {times.map((x) => (
              <option key={x} value={x}>
                {x} 秒
                {out.automaticDuration === 'source-video' ? '（自动）' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(issue || submit.error) && (
        <p className="text-sm text-destructive" role="alert">
          {issue || submit.error?.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <span className="text-xs text-muted-foreground">
          使用 MagicLight
          专属账号积分，按模型及输入、输出规格计费。不会自动发布。
        </span>
        <Button
          disabled={busy || !input.success || !!issue}
          onClick={() => {
            if (
              window.confirm(
                `确认使用 MagicLight 积分生成「${title}」？\n${model.name} · 原片 ${source?.duration} 秒 → 成片 ${duration} 秒 · ${definition} · ${aspect === 'auto' ? '自动画幅' : aspect}\n实际扣费以 MagicLight 为准。`,
              )
            )
              submit.mutate();
          }}
        >
          <Wand2 />
          {submit.isPending ? '正在提交…' : '生成改编视频'}
        </Button>
      </div>
    </fieldset>
  );
}
export function RemixDetail({
  run,
  writable,
  reuse,
}: {
  run: StudioCloneRun;
  writable: boolean;
  reuse: () => void;
}) {
  return (
    <section className="min-w-0 space-y-4 rounded-lg border bg-card p-4 text-sm">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="break-all font-semibold">{run.title}</h2>
        <Badge variant="info">视频改编</Badge>
      </header>
      {run.outputVideoUrl ? (
        <VideoComparison
          key={JSON.stringify([run.id, run.sourceVideoUrl, run.outputVideoUrl])}
          source={run.sourceVideoUrl}
          output={run.outputVideoUrl}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            参考视频
            <video
              className="max-h-80 w-full rounded-md bg-muted"
              controls
              playsInline
              preload="metadata"
              src={run.sourceVideoUrl}
            />
          </div>
          <div>
            改编成片
            <p className="py-3 text-muted-foreground">
              {run.generationStatus === 'failed'
                ? '暂无成片'
                : run.stage === 'waiting'
                  ? '等待后台提交…'
                  : '处理中，离开页面不影响生成。'}
            </p>
          </div>
        </div>
      )}
      {!!run.remixReferences?.length && (
        <div className="space-y-2">
          <p className="font-medium">参考素材</p>
          <ReferenceList items={run.remixReferences} />
        </div>
      )}
      {run.generationErrorMessage && (
        <p role="alert" className="text-destructive">
          {run.generationErrorMessage}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {run.generationModel} · {run.generationResolution} ·{' '}
        {run.generationRatio === 'auto' ? '自动画幅' : run.generationRatio} ·{' '}
        {run.generationDurationSec} 秒
      </p>
      <div className="flex items-center justify-between">
        改编提示词
        <Button
          variant="ghost"
          size="xs"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(run.requirements);
              toast.success('已复制');
            } catch {
              toast.error('请手动选择提示词复制');
            }
          }}
        >
          <Copy />
          复制
        </Button>
      </div>
      <p className="whitespace-pre-wrap break-words rounded-md bg-muted p-3">
        {run.requirements}
      </p>
      <div className="flex flex-wrap gap-2">
        {writable &&
          run.stage !== 'unknown' &&
          run.generationStatus !== 'queued' && (
            <Button variant="outline" onClick={reuse}>
              {run.remixReferences?.length
                ? '复用原片、素材与提示词'
                : '复用原片与提示词'}
            </Button>
          )}
        {(run.videoId || run.outputVideoUrl) && (
          <CloneLinks key={run.id} run={run} writable={writable} />
        )}
      </div>
    </section>
  );
}
