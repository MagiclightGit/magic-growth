import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Paperclip, X, RefreshCw } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { post } from '@/lib/api';
import type { AttachmentSync } from '@guangmo/contracts';
import { mailFileLimit, mailFileName, type MailFile } from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { toast } from 'sonner';

export function SyncAttachments({
  base,
  id,
  state,
}: {
  base: string;
  id: string;
  state?: AttachmentSync | null;
}) {
  const client = useQueryClient();
  const sync = useMutation({
    mutationFn: () =>
      post<{ message: string }>(
        `${base}/inbox/${encodeURIComponent(id)}/sync-attachments`,
        {},
      ),
    onSuccess: async () => {
      await Promise.all(
        ['outreach-detail', 'outreach-inbox-detail'].map((key) =>
          client.invalidateQueries({ queryKey: [key, base] }),
        ),
      );
    },
    onError: (error) => toast.error(error.message),
  });
  const busy =
    sync.isPending || state?.status === 'queued' || state?.status === 'running';
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => sync.mutate()}
        title="仅检查这封来信，不发送邮件"
      >
        <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
        {busy ? '同步中…' : '重新同步附件'}
      </Button>
      <span
        role="status"
        className={
          state?.status === 'failed'
            ? 'text-destructive'
            : 'text-muted-foreground'
        }
      >
        {sync.isPending ? '正在提交' : state?.message}
      </span>
    </div>
  );
}

function size(bytes: number) {
  return bytes >= 1048576
    ? `${(bytes / 1048576).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;
}
function Thumbnail({ src, name }: { src: string; name: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={`预览 ${name}`}
          className="shrink-0 overflow-hidden rounded border hover:border-primary"
        >
          <img
            loading="lazy"
            alt={name}
            src={src}
            className="size-14 object-cover"
          />
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl grid-cols-1">
        <DialogTitle className="truncate pr-6">{name}</DialogTitle>
        <img
          className="mx-auto max-h-[72dvh] object-contain"
          src={src}
          alt={name}
        />
      </DialogContent>
    </Dialog>
  );
}
function LocalImage({ file }: { file: File }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const reader = new FileReader();
    reader.onload = () => setSrc(String(reader.result));
    reader.readAsDataURL(file);
    return () => reader.abort();
  }, [file]);
  return src ? <Thumbnail src={src} name={file.name} /> : null;
}
export function MailFiles({
  base,
  files,
}: {
  base: string;
  files?: MailFile[];
}) {
  if (!files?.length) return null;
  return (
    <div className="mt-3 space-y-2 border-t pt-2 text-xs">
      <span className="flex items-center gap-1 text-muted-foreground">
        <Paperclip className="size-3.5" />
        附件 · {files.length}
      </span>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-2">
        {files.map((file) => {
          const url = `/api${base}/attachments/${file.id}`;
          return (
            <div
              key={file.id}
              className="flex min-w-0 items-center gap-2 rounded-md border bg-card p-2"
            >
              {file.imageType && file.available ? (
                <Thumbnail src={url + '?preview=1'} name={file.filename} />
              ) : (
                <FileText className="size-5 shrink-0 text-primary" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" title={file.filename}>
                  {file.filename}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {file.available ? size(file.size) : '未保存，请查看原邮箱'}
                </p>
              </div>
              {file.available && (
                <Button asChild size="sm" variant="ghost">
                  <a
                    download={file.filename}
                    href={url}
                    aria-label={`下载 ${file.filename}`}
                  >
                    <Download className="size-4" />
                    下载
                  </a>
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
export function addFiles(
  current: File[],
  added: File[],
  change: (next: File[]) => void,
) {
  const next = [...current, ...added];
  if (
    next.length > 8 ||
    next.reduce((sum, file) => sum + file.size, 0) > mailFileLimit
  ) {
    toast.error('最多添加 8 个附件，总计不超过 10 MB');
    return;
  }
  for (const file of added)
    if (!file.size || !mailFileName.safeParse(file.name).success) {
      toast.error(`${file.name}：文件为空或格式不支持`);
      return;
    }
  change(next);
}
export function FilePicker({
  files,
  change,
  disabled,
}: {
  files: File[];
  change: (next: File[]) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <input
          ref={input}
          type="file"
          multiple
          hidden
          disabled={disabled}
          accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.zip,.txt,.mp4,.mov,.mp3"
          onChange={(event) => {
            addFiles(files, Array.from(event.target.files ?? []), change);
            event.target.value = '';
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <Paperclip className="size-4" />
          添加附件
        </Button>
        {files.length
          ? `${files.length}/8 个 · ${size(files.reduce((sum, file) => sum + file.size, 0))} / 10 MB`
          : '可拖入文件或粘贴截图 · 最多 8 个，共 10 MB'}
      </div>
      <div className="flex flex-wrap gap-2">
        {files.map((file, index) => (
          <div
            key={`${index}-${file.name}`}
            className="flex max-w-full items-center gap-2 rounded border bg-card p-1.5 text-xs"
          >
            {/\.(png|jpe?g|gif|webp)$/i.test(file.name) ? (
              <LocalImage file={file} />
            ) : (
              <FileText className="size-4 shrink-0 text-primary" />
            )}
            <span className="max-w-40 truncate" title={file.name}>
              {file.name}
            </span>
            <span className="shrink-0 text-muted-foreground">
              {size(file.size)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`移除 ${file.name}`}
              disabled={disabled}
              onClick={() =>
                change(files.filter((_, position) => position !== index))
              }
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
