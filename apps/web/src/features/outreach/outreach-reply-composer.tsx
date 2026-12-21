import { useRef, useState, type KeyboardEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CornerUpLeft, Send, Sparkles } from 'lucide-react';
import {
  formatReplySubject,
  type OutreachProvider,
  type OutreachReplySendResult,
} from '@guangmo/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { addFiles, FilePicker } from './mail-files';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { post } from '@/lib/api';

type ReplySnippet = {
  id: string;
  label: string;
  build: (creatorName: string) => string;
};

const REPLY_SNIPPETS: ReplySnippet[] = [
  {
    id: 'brief',
    label: '发合作简报与交付',
    build: (name) =>
      `Hi ${name || 'there'},\n\nThanks for getting back to us! Here are the key details for the collaboration:\n\n• Format & Deliverables: 1 dedicated integration (60–90s) or dedicated short-form video showcasing the product in action, plus a pinned link in the description.\n• Target Audience: Tattoo enthusiasts and creators looking for custom tattoo design ideas.\n• Usage Rights: Organic reposting on our social channels (optional whitelisting can be discussed separately).\n• Timeline: Flexible within the next 2–3 weeks.\n\nLet us know if this aligns with your workflow and if you'd like to move forward!\n\nBest regards,`,
  },
  {
    id: 'negotiate',
    label: '协商报价',
    build: (name) =>
      `Hi ${name || 'there'},\n\nThanks for sharing your rate! We really enjoy your content and would love to work together.\n\nFor this initial test campaign, our current budget is around $[Amount] for a single integration. Would that work for a first collaboration? If it performs well, we'd be excited to set up a multi-video package.\n\nLooking forward to your thoughts!\n\nBest regards,`,
  },
  {
    id: 'confirm',
    label: '确认排期与脚本',
    build: (name) =>
      `Hi ${name || 'there'},\n\nSounds great — we'd love to move forward with those terms!\n\nNext steps:\n1. Please share your preferred publishing window and invoicing details.\n2. We'll send over the talking points, tracking link, and product access right away.\n\nExcited to collaborate!\n\nBest regards,`,
  },
];

export type ReplyDraft = {
  files?: File[];
  subject: string;
  body: string;
};

export function ReplyComposer({
  base,
  replyId,
  creatorName,
  mailbox,
  provider,
  recipient,
  defaultSubject,
  blockedReason,
  draft,
  onDraftChange,
  compact = false,
  onSent,
  onCancel,
}: {
  base: string;
  replyId: string;
  creatorName: string;
  mailbox: string;
  provider: OutreachProvider;
  recipient: string;
  defaultSubject: string;
  blockedReason?: string | null;
  draft?: ReplyDraft;
  onDraftChange?: (next: ReplyDraft) => void;
  compact?: boolean;
  onSent: (result: OutreachReplySendResult) => void;
  onCancel?: () => void;
}) {
  const normalizedDefault = formatReplySubject(defaultSubject);
  const [localDraft, setLocalDraft] = useState<ReplyDraft>({
    subject: normalizedDefault,
    body: '',
  });
  const [showSubject, setShowSubject] = useState(false);
  const requestKeyRef = useRef<string>(crypto.randomUUID());
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const current = draft ?? localDraft;
  const setCurrent = (next: ReplyDraft) => {
    if (onDraftChange) onDraftChange(next);
    else setLocalDraft(next);
  };

  const send = useMutation({
    mutationFn: async () =>
      post<OutreachReplySendResult>(
        `${base}/inbox/${encodeURIComponent(replyId)}/reply`,
        {
          key: requestKeyRef.current,
          subject: current.subject.trim() || normalizedDefault,
          body: current.body.trim(),
          attachments: await Promise.all(
            (current.files ?? []).map(async (file) => ({
              filename: file.name,
              content: await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () =>
                  resolve(String(reader.result).split(',')[1]!);
                reader.onerror = () =>
                  reject(new Error('读取附件失败，请重新添加'));
                reader.readAsDataURL(file);
              }),
            })),
          ),
        },
      ),
    onSuccess: (result) => {
      requestKeyRef.current = crypto.randomUUID();
      setCurrent({ subject: normalizedDefault, body: '' });
      setShowSubject(false);
      onSent(result);
    },
  });

  const trimmedBody = current.body.trim();
  const files = current.files ?? [];
  const changeFiles = (next: File[]) => setCurrent({ ...current, files: next });
  const canSubmit = !blockedReason && trimmedBody.length > 0 && !send.isPending;

  function handleSubmit() {
    if (!canSubmit) return;
    send.mutate();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  }

  function insertSnippet(snippet: ReplySnippet) {
    const text = snippet.build(creatorName);
    const nextBody = current.body.trim()
      ? `${current.body.trimEnd()}\n\n${text}`
      : text;
    setCurrent({ ...current, body: nextBody });
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextBody.length, nextBody.length);
      }
    });
  }

  return (
    <div
      className={
        compact
          ? 'mt-2 space-y-2 rounded-md border bg-muted/20 p-2.5'
          : 'space-y-2.5 border-t bg-card p-3'
      }
    >
      {/* Routing bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-muted-foreground">
          <CornerUpLeft className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="font-medium text-foreground">同线程回复</span>
          <span className="truncate font-mono text-[11px]">{mailbox}</span>
          <Badge variant="neutral" className="text-[10px]">
            {provider === 'resend' ? 'Resend' : 'Google'}
          </Badge>
          <span>→</span>
          <span className="truncate font-mono text-[11px] text-foreground">
            {recipient}
          </span>
        </div>
        <button
          type="button"
          className="text-[11px] text-muted-foreground hover:text-primary"
          onClick={() => setShowSubject((open) => !open)}
        >
          {showSubject ? '隐藏主题' : '修改主题'}
        </button>
      </div>

      {blockedReason && (
        <p
          role="alert"
          className="rounded-md bg-status-warning-bg px-2.5 py-1.5 text-xs text-status-warning-fg"
        >
          {blockedReason}
        </p>
      )}

      {showSubject && (
        <div className="flex items-center gap-2">
          <label
            htmlFor={`reply-subject-${replyId}`}
            className="shrink-0 text-xs text-muted-foreground"
          >
            主题
          </label>
          <Input
            id={`reply-subject-${replyId}`}
            value={current.subject}
            maxLength={120}
            disabled={Boolean(blockedReason) || send.isPending}
            onChange={(event) =>
              setCurrent({ ...current, subject: event.target.value })
            }
            className="h-8 text-xs"
            placeholder={normalizedDefault}
          />
        </div>
      )}

      {/* Quick snippets */}
      {!blockedReason && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Sparkles className="h-3 w-3" />
            快捷话术：
          </span>
          {REPLY_SNIPPETS.map((snippet) => (
            <button
              key={snippet.id}
              type="button"
              disabled={send.isPending}
              onClick={() => insertSnippet(snippet)}
              className="rounded-md border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50"
            >
              + {snippet.label}
            </button>
          ))}
        </div>
      )}

      <div
        className="space-y-2"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!blockedReason && !send.isPending)
            addFiles(files, Array.from(event.dataTransfer.files), changeFiles);
        }}
      >
        <Textarea
          onPaste={(event) => {
            if (event.clipboardData.files.length) {
              event.preventDefault();
              addFiles(
                files,
                Array.from(event.clipboardData.files),
                changeFiles,
              );
            }
          }}
          ref={textareaRef}
          aria-label="回复正文"
          value={current.body}
          maxLength={10000}
          disabled={Boolean(blockedReason) || send.isPending}
          onChange={(event) =>
            setCurrent({ ...current, body: event.target.value })
          }
          onKeyDown={handleKeyDown}
          placeholder="输入回复内容…（支持 ⌘/Ctrl + Enter 发送，自动携带原线程 In-Reply-To / References）"
          className={
            compact
              ? 'min-h-[96px] bg-card text-[13px] leading-relaxed'
              : 'min-h-[120px] resize-y bg-card text-[13px] leading-relaxed'
          }
        />

        <FilePicker
          files={files}
          change={changeFiles}
          disabled={Boolean(blockedReason) || send.isPending}
        />
      </div>
      {send.error && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {send.error.message}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {trimmedBody.length > 0
            ? `${current.body.length} / 10000 字 · 发送后 Worker 优先投递（约 15 秒内）`
            : '自动保留原主题 Re: 并关联对方 Message-ID，归入同一邮件会话'}
        </p>
        <div className="flex items-center gap-1.5">
          {onCancel && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={send.isPending}
              onClick={onCancel}
            >
              取消
            </Button>
          )}
          {current.body.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={send.isPending}
              onClick={() => setCurrent({ ...current, body: '' })}
            >
              清空
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            <Send className="h-3.5 w-3.5" />
            {send.isPending ? '正在加入队列…' : '发送回复'}
          </Button>
        </div>
      </div>
    </div>
  );
}
