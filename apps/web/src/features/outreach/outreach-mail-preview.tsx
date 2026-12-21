import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { HoverCard } from 'radix-ui';
import type { OutreachMailPreview } from '@guangmo/contracts';
import { ErrorState, Loading } from '@/components/page-state';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { api, dateTime } from '@/lib/api';
import {
  foldHtmlHistory,
  renderPlainMail,
  missingReplyText,
} from './mail-history';
import { MailFiles } from './mail-files';

const mailTags = [
  'a',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'font',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
];
const mailAttributes = ['href', 'colspan', 'rowspan'];

export function RenderedEmail({
  html,
  text,
}: {
  html?: string | null;
  text: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let active = true;
    const plain = () =>
      renderPlainMail(
        container,
        text.trim() ? text : '这封邮件没有可显示的正文。',
      );
    const finish = () => {
      container.querySelectorAll('a').forEach((link) => {
        if (!/^(https?:\/\/|mailto:)/i.test(link.getAttribute('href') ?? '')) {
          link.removeAttribute('href');
          return;
        }
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      });
      if (!container.textContent?.trim() && !container.querySelector('hr')) {
        plain();
      } else {
        foldHtmlHistory(container);
        const visible = container.cloneNode(true) as HTMLElement;
        visible
          .querySelectorAll('details,blockquote')
          .forEach((node) => node.remove());
        if (missingReplyText(text, visible.textContent ?? '')) plain();
      }
    };
    const render = async () => {
      if (!html) return plain();
      if ('setHTML' in container && typeof container.setHTML === 'function') {
        container.setHTML(html, {
          sanitizer: { elements: mailTags, attributes: mailAttributes },
        });
      } else {
        const { default: purify } = await import('dompurify');
        if (!active) return;
        container.replaceChildren(
          purify.sanitize(html, {
            ALLOWED_TAGS: [...mailTags, '#text'],
            ALLOWED_ATTR: mailAttributes,
            ALLOW_ARIA_ATTR: false,
            ALLOW_DATA_ATTR: false,
            KEEP_CONTENT: false,
            RETURN_DOM_FRAGMENT: true,
          }) ?? '',
        );
      }
      finish();
    };
    void render().catch(() => {
      if (!active) return;
      plain();
    });
    return () => {
      active = false;
      container.replaceChildren();
      container.classList.remove('whitespace-pre-wrap');
    };
  }, [html, text]);
  return (
    <div
      ref={ref}
      className="text-sm leading-relaxed [overflow-wrap:anywhere] [&_a]:text-primary [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:border-s-2 [&_blockquote]:ps-3 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:ps-6 [&_p]:mb-2 [&_pre]:whitespace-pre-wrap [&_table]:mb-2 [&_td]:p-1 [&_th]:p-1 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:ps-6"
    />
  );
}

export function MailPreview({
  endpoint,
  row,
  sent = false,
}: {
  endpoint: string;
  row: { subject: string; excerpt: string };
  sent?: boolean;
}) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const preview = useQuery({
    queryKey: ['outreach-mail-preview', endpoint],
    queryFn: ({ signal }) => api<OutreachMailPreview>(endpoint, { signal }),
    enabled: hoverOpen || dialogOpen,
    staleTime: 30_000,
  });
  const reply = preview.data;
  const original = reply?.original;
  const title = original?.subject || row.subject;
  const body = (
    <>
      {preview.isPending && <Loading />}
      {preview.error && (
        <ErrorState
          error={preview.error}
          retry={() => void preview.refetch()}
        />
      )}
      {reply && (
        <>
          <dl className="mb-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-b pb-3 text-xs [overflow-wrap:anywhere]">
            <dt className="text-muted-foreground">发件人</dt>
            <dd>{reply.sender}</dd>
            <dt className="text-muted-foreground">收件箱</dt>
            <dd>{reply.recipient}</dd>
            {reply.occurredAt && (
              <>
                <dt className="text-muted-foreground">
                  {sent ? '发送时间' : '收到时间'}
                </dt>
                <dd>{dateTime(reply.occurredAt)}</dd>
              </>
            )}
          </dl>
          {!original && (
            <p className="mb-2 text-xs text-muted-foreground">
              此历史回信仅保留了已同步的文本片段。
            </p>
          )}
          {original?.truncated && (
            <p className="mb-2 text-xs text-muted-foreground">
              邮件超过预览大小限制，显示已保存的正文。
            </p>
          )}
          <RenderedEmail
            html={original?.html}
            text={original?.text || reply.savedExcerpt}
          />
          <MailFiles
            base={endpoint.split('/inbox/')[0]!}
            files={reply.attachments}
          />
        </>
      )}
    </>
  );
  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(open) => {
        setDialogOpen(open);
        if (open) setHoverOpen(false);
      }}
    >
      <HoverCard.Root
        open={hoverOpen && !dialogOpen}
        onOpenChange={setHoverOpen}
        openDelay={350}
        closeDelay={180}
      >
        <HoverCard.Trigger asChild>
          <DialogTrigger
            type="button"
            onPointerUp={(event) => {
              if (event.pointerType === 'touch') {
                setHoverOpen(false);
                setDialogOpen(true);
              }
            }}
            className="block w-full rounded-sm text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="block font-medium">{row.subject}</span>
            <span className="line-clamp-2 text-xs text-muted-foreground">
              {row.excerpt || '查看邮件原文'}
            </span>
          </DialogTrigger>
        </HoverCard.Trigger>
        <HoverCard.Portal>
          <HoverCard.Content
            side="right"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="z-40 max-h-[min(65dvh,var(--radix-hover-card-content-available-height))] w-[min(36rem,calc(100vw-1.5rem))] overflow-auto overscroll-contain rounded-lg border bg-card p-4 text-card-foreground shadow-lg"
            onEscapeKeyDown={() => setHoverOpen(false)}
          >
            <p className="mb-2 font-semibold [overflow-wrap:anywhere]">
              {title}
            </p>
            {body}
          </HoverCard.Content>
        </HoverCard.Portal>
      </HoverCard.Root>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-3 p-4 sm:max-w-3xl"
        aria-describedby={undefined}
      >
        <DialogTitle className="pr-7 [overflow-wrap:anywhere]">
          {title}
        </DialogTitle>
        <div className="min-w-0 overflow-auto overscroll-contain">{body}</div>
      </DialogContent>
    </Dialog>
  );
}
