import { useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import {
  remixTypes,
  remixTokens,
  remixLabels,
  remixLimit,
  remixReferenceIssue,
  type RemixModel,
  type RemixReference,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

export function ReferenceList({
  items,
  remove,
  mention,
}: {
  items: RemixReference[];
  remove?: (index: number) => void;
  mention?: (token: string) => void;
}) {
  const tokens = remixTokens(items);
  return (
    <div className="flex flex-wrap gap-2">
      {items.map(({ type, url, duration }, i) => (
        <div
          key={url}
          className="max-w-full space-y-1 rounded-md border bg-card p-1.5"
        >
          {type === 'image' ? (
            <a href={url} target="_blank" rel="noreferrer">
              <img
                src={url}
                alt={tokens[i]}
                className="h-20 w-32 rounded bg-muted object-contain"
              />
            </a>
          ) : type === 'video' ? (
            <video
              controls
              playsInline
              preload="metadata"
              className="h-24 w-52 max-w-full rounded bg-muted"
              src={url}
            />
          ) : (
            <audio
              className="h-10 w-60 max-w-full"
              controls
              src={url}
              preload="metadata"
            />
          )}
          <div className="flex items-center gap-1 text-xs">
            {mention ? (
              <Button
                type="button"
                variant="link"
                size="xs"
                onClick={() => mention(tokens[i]!)}
              >
                {tokens[i]}
              </Button>
            ) : (
              tokens[i]
            )}{' '}
            {duration && `${duration}s`}
            {remove && (
              <Button
                type="button"
                className="ml-auto"
                variant="ghost"
                size="icon-xs"
                aria-label={`移除 ${tokens[i]}`}
                onClick={() => remove(i)}
              >
                <X />
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function RemixReferences({
  product,
  model,
  items,
  onChange,
  onBusy,
  seconds,
  remove,
  mention,
  disabled,
}: {
  product: string;
  model: RemixModel;
  items: RemixReference[];
  onChange: (items: RemixReference[]) => void;
  onBusy: (busy: boolean) => void;
  seconds: number;
  remove: (index: number) => void;
  mention: (token: string) => void;
  disabled: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const limits = remixTypes
    .map((type) => ({ type, ...remixLimit(model, type) }))
    .filter((l) => l.count && l.extensions.length);
  async function add(files: File[]) {
    if (disabled || !files.length) return;
    setError('');
    onBusy(true);
    const next = [...items];
    try {
      for (const [index, file] of files.entries()) {
        setProgress(`上传中 ${index + 1}/${files.length}`);
        const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
        const limit = limits.find((l) => l.extensions.includes(ext));
        if (!limit) throw new Error(`当前模型不支持 ${file.name}`);
        if (!file.size || file.size > limit.bytes)
          throw new Error(
            `请选择非空且不超过 ${limit.bytes / 1048576} MB 的文件`,
          );
        if (
          next.filter((r) => r.type === limit.type).length >= limit.count ||
          (limit.type !== 'audio' &&
            1 + next.filter((r) => r.type !== 'audio').length >=
              (model.references.maxVisualCount ?? Infinity))
        )
          throw new Error('参考素材数量已达当前模型上限');
        const query = new URLSearchParams({
          product,
          purpose: 'remix-reference',
          model: model.modelId,
          ext,
        });
        const ref = await api<RemixReference>(
          `/studio/videos/upload?${query}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file,
          },
        );
        const problem = remixReferenceIssue(model, [...next, ref], seconds);
        if (problem) throw new Error(`${file.name}：${problem}`);
        next.push(ref);
        onChange([...next]);
      }
    } catch (e) {
      setError(
        `${e instanceof Error ? e.message : '上传失败'}。已停止本批上传，之前成功的素材已保留。`,
      );
    } finally {
      onBusy(false);
      setProgress('');
    }
  }
  return (
    <div
      className="min-w-0 space-y-2 rounded-md border p-3"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void add(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">参考素材（选填）</span>
        <input
          hidden
          ref={picker}
          type="file"
          multiple
          accept={limits
            .flatMap((l) => l.extensions.map((ext) => '.' + ext))
            .join(',')}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void add(files);
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!limits.length || disabled}
          onClick={() => picker.current?.click()}
        >
          <Upload />
          {progress || '上传参考素材'}
        </Button>
      </div>
      <p className="break-words text-xs leading-5 text-muted-foreground">
        {limits
          .map((l) => {
            const rule = model.references[l.type];
            const total = rule?.maxTotalDuration
              ? ` · ${l.type === 'video' ? '含原片' : ''}总计 ≤ ${rule.maxTotalDuration} 秒`
              : '';
            return `${remixLabels[l.type]} ${items.filter((r) => r.type === l.type).length}/${l.count} · ${l.extensions.join('/')} ≤ ${l.bytes / 1048576} MB${total}`;
          })
          .join('；') || '当前模型只支持原片。'}
      </p>
      <ReferenceList items={items} remove={remove} mention={mention} />
      <p className="text-xs text-muted-foreground">
        原片为{' '}
        <Button
          type="button"
          variant="link"
          size="xs"
          onClick={() => mention('@video1')}
        >
          @video1
        </Button>
        。可拖入文件，点击编号插入提示词。
      </p>
      {error && (
        <p role="alert" className="break-all text-xs text-status-danger-fg">
          {error}
        </p>
      )}
    </div>
  );
}
