import { IntentBadges } from './intent-badges';
import { SubscriptionConfirm } from './subscription-confirm';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  OUTREACH_SEND_WINDOWS,
  creatorCountryOptions,
  creatorEngagementInput,
  creatorTypePresets,
  formatCountryLabel,
  type Creator,
  type CreatorEngagement,
  type MagicTattooTemplateId,
  type OutreachMailTemplate,
  type OutreachMailbox,
  type OutreachMailboxItem,
  type OutreachMessage,
  type OutreachReply,
} from '@guangmo/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MailFiles, SyncAttachments } from './mail-files';
import { RenderedEmail } from './outreach-mail-preview';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState, Loading } from '@/components/page-state';
import { api, dateTime, post } from '@/lib/api';
import { CornerUpLeft } from 'lucide-react';
import { ContactSection, CooperationSection } from './creator-engagement';
import { ReplyComposer } from './outreach-reply-composer';
import { PersonalEditor, usePersonalTemplate } from './personal-template';
export { MailboxStatus } from './outreach-mailboxes';

const mailStatus = {
  queued: ['待处理', 'warning'],
  sending: ['正在发送', 'info'],
  sent: ['已发送', 'success'],
  stopped: ['已停发', 'neutral'],
  failed: ['失败', 'danger'],
  uncertain: ['待核对', 'warning'],
} as const;

const templateNames: Record<string, string> = {
  partnership: '合作咨询',
  sponsorship: '视频赞助',
  general: '通用合作',
  paid: '付费合作',
};

type Detail = {
  creator: Creator;
  messages: OutreachMessage[];
  replies: (OutreachReply & { rootId: string })[];
};

type DetailTab = 'mail' | 'contact' | 'cooperation';

export function CreatorDetail({
  actorId,
  base,
  id,
  mailbox,
  writable,
  admin,
  modal = false,
  onClose,
  onDeleted,
  onBatch,
}: {
  actorId?: string;
  base: string;
  id: string;
  mailbox?: OutreachMailbox;
  writable: boolean;
  admin: boolean;
  modal?: boolean;
  onClose: () => void;
  onDeleted: () => void;
  onBatch: (id: string) => void;
}) {
  const [tab, setTab] = useState<DetailTab>('mail');
  const [composing, setComposing] = useState(false);
  const composeId = useId();
  const detailTitleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, [modal]);
  const client = useQueryClient();
  const [notice, setNotice] = useState('');
  const detail = useQuery({
    queryKey: ['outreach-detail', base, id],
    queryFn: () => api<Detail>(`${base}/creators/${encodeURIComponent(id)}`),
    refetchInterval: 10000,
  });
  const { creator, messages, replies } = detail.data ?? {};
  const canEdit = writable && !creator?.deletedAt;
  const savedContact = creator?.engagement?.contact?.email;
  const suppressedMail = messages?.find(
    (mail) =>
      mail.unsubscribed && mail.recipient === (savedContact || creator?.email),
  );
  const mailboxBlock = creator?.unsubscribed
    ? '此联系人已退订。'
    : !mailbox
      ? '正在读取发件池状态。'
      : mailbox.status !== 'connected'
        ? '发件池暂未连通，请在顶部检查 Resend 或 Google 发件箱配置。'
        : !mailbox.creatorDailyLimit
          ? '管理员尚未开启正式发信额度。'
          : mailbox.paused
            ? '发件池已暂停，恢复后即可发送。'
            : undefined;
  const contact = savedContact && !mailboxBlock ? savedContact : undefined;
  const needsEmailFirst = !savedContact;

  const invalidateLists = () => {
    void client.invalidateQueries({ queryKey: ['outreach-creators'] });
    void client.invalidateQueries({ queryKey: ['outreach-ready-ids'] });
    void client.invalidateQueries({
      queryKey: ['outreach-creator-summary', base],
    });
    void client.invalidateQueries({ queryKey: ['outreach-today', base] });
    void client.invalidateQueries({ queryKey: ['outreach-inbox', base] });
    void client.invalidateQueries({
      queryKey: ['outreach-inbox-detail', base],
    });
  };

  const updateProfile = useMutation({
    mutationFn: (payload: {
      country?: string | null;
      creatorType?: string | null;
    }) =>
      api<{ id: string; country: string | null; creatorType: string | null }>(
        `${base}/creators/${encodeURIComponent(id)}/profile`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (saved) => {
      client.setQueryData<Detail>(
        ['outreach-detail', base, id],
        (current) =>
          current && {
            ...current,
            creator: {
              ...current.creator,
              country: saved.country,
              creatorType: saved.creatorType,
            },
          },
      );
      setNotice('创作者国家/类型标签已更新。');
      invalidateLists();
    },
  });

  const updateEngagementCache = (
    engagement: CreatorEngagement,
    message: string,
  ) => {
    client.setQueryData<Detail>(
      ['outreach-detail', base, id],
      (current) =>
        current && {
          ...current,
          creator: {
            ...current.creator,
            email: engagement.contact?.email ?? '',
            engagement,
          },
        },
    );
    setNotice(message);
    void detail.refetch();
    invalidateLists();
  };

  const refresh = (message: string) => {
    setNotice(message);
    void detail.refetch();
    invalidateLists();
  };

  const stageLabel = creator?.engagement?.cooperation?.stage;
  const messageCount = messages?.length ?? 0;

  const content = (
    <section
      className="min-w-0 rounded-lg border bg-card"
      aria-label="创作者详情"
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b p-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id={detailTitleId}
              className="min-w-0 text-sm font-semibold break-all"
            >
              {creator?.name || '创作者详情'}
            </h2>
            {creator?.deletedAt && <Badge variant="neutral">已删除</Badge>}
            {creator && (
              <Badge variant="neutral">
                {creator.youtubeSource
                  ? 'YouTube'
                  : creator.batchId
                    ? 'CSV 导入'
                    : '手动录入'}
              </Badge>
            )}
            {creator &&
              (creator.unsubscribed ? (
                <>
                  <Badge variant="danger">已退订</Badge>
                  {admin && canEdit && suppressedMail && (
                    <RevokeButton
                      key={suppressedMail.id}
                      base={base}
                      mail={suppressedMail}
                      onChange={refresh}
                    />
                  )}
                </>
              ) : savedContact ? (
                <Badge variant="success">可发信</Badge>
              ) : creator.email ? (
                <Badge variant="warning">待确认邮箱</Badge>
              ) : (
                <Badge variant="neutral">待补邮箱</Badge>
              ))}
          </div>
          {creator && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <a
                href={creator.link}
                target="_blank"
                rel="noreferrer"
                className="break-all text-primary hover:underline"
              >
                {creator.link}
              </a>
              {(savedContact || creator.email) && (
                <span className="break-all">
                  邮箱：{savedContact || creator.email}
                </span>
              )}
              {creator.youtubeSource && (
                <a
                  className="text-primary hover:underline"
                  href={`https://www.youtube.com/watch?v=${creator.youtubeSource.videoId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  来源视频（{creator.youtubeSource.keyword}）
                </a>
              )}
              {creator.batchId && (
                <button
                  type="button"
                  className="text-primary hover:underline"
                  onClick={() => onBatch(creator.batchId!)}
                >
                  查看导入批次
                </button>
              )}
            </div>
          )}
          {creator && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
              {canEdit ? (
                <>
                  <label className="inline-flex items-center gap-1 text-muted-foreground">
                    <span>国家</span>
                    <select
                      aria-label="创作者国家"
                      value={creator.country ?? ''}
                      disabled={updateProfile.isPending}
                      onChange={(event) =>
                        updateProfile.mutate({
                          country: event.target.value || null,
                        })
                      }
                      className="h-7 rounded-md border border-input bg-card px-1.5 text-xs text-foreground"
                    >
                      <option value="">未填写</option>
                      {creator.country &&
                        !creatorCountryOptions.some(
                          (item) => item.code === creator.country,
                        ) && (
                          <option value={creator.country}>
                            {formatCountryLabel(creator.country)}
                          </option>
                        )}
                      {creatorCountryOptions.map((item) => (
                        <option key={item.code} value={item.code}>
                          {item.label} ({item.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1 text-muted-foreground">
                    <span>类型</span>
                    <select
                      aria-label="创作者类型"
                      value={creator.creatorType ?? ''}
                      disabled={updateProfile.isPending}
                      onChange={(event) =>
                        updateProfile.mutate({
                          creatorType: event.target.value || null,
                        })
                      }
                      className="h-7 rounded-md border border-input bg-card px-1.5 text-xs text-foreground"
                    >
                      <option value="">未分类</option>
                      {creator.creatorType &&
                        !creatorTypePresets.includes(
                          creator.creatorType as (typeof creatorTypePresets)[number],
                        ) && (
                          <option value={creator.creatorType}>
                            {creator.creatorType}
                          </option>
                        )}
                      {creatorTypePresets.map((preset) => (
                        <option key={preset} value={preset}>
                          {preset}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <>
                  {creator.country && (
                    <Badge variant="neutral">
                      {formatCountryLabel(creator.country)}
                    </Badge>
                  )}
                  {creator.creatorType && (
                    <Badge variant="info">{creator.creatorType}</Badge>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {creator && canEdit && (
            <Button
              size="sm"
              disabled={creator.unsubscribed}
              title={
                creator.unsubscribed ? '收件人已退订，无法写邮件' : undefined
              }
              aria-expanded={composing && !creator.unsubscribed}
              aria-controls={composing ? composeId : undefined}
              onClick={() => {
                setTab('mail');
                setComposing((open) => !open);
              }}
            >
              {composing && !creator.unsubscribed ? '收起写信' : '写邮件'}
            </Button>
          )}
          {creator && canEdit && (
            <DeleteCreatorButton
              base={base}
              creator={creator}
              onDeleted={onDeleted}
            />
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (dialogRef.current) dialogRef.current.close();
              else onClose();
            }}
          >
            关闭
          </Button>
        </div>
      </div>

      {detail.isPending && (
        <div className="p-3">
          <Loading />
        </div>
      )}
      {detail.error && (
        <div className="p-3">
          <ErrorState
            error={detail.error}
            retry={() => void detail.refetch()}
          />
        </div>
      )}

      {creator && (
        <>
          {/* Section tabs */}
          <nav
            aria-label="创作者详情分区"
            className="flex flex-wrap gap-1 border-b px-3"
          >
            {(
              [
                {
                  id: 'mail',
                  label: messageCount
                    ? `发信与往来 (${messageCount})`
                    : '发信与往来',
                },
                {
                  id: 'contact',
                  label: savedContact ? '联系资料' : '联系资料（待完善）',
                },
                {
                  id: 'cooperation',
                  label: stageLabel ? `合作进展 · ${stageLabel}` : '合作进展',
                },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  className={`-mb-px border-b-2 px-3 py-2 text-[13px] ${
                    active
                      ? 'border-primary font-medium text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                  onClick={() => setTab(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="space-y-3 p-3">
            {notice && (
              <p
                role="status"
                className="rounded-md bg-status-info-bg px-2.5 py-1.5 text-xs text-status-info-fg"
              >
                {notice}
              </p>
            )}

            {tab === 'mail' && (
              <div className="space-y-3">
                {canEdit && !creator.unsubscribed && composing && (
                  <div id={composeId}>
                    {needsEmailFirst ? (
                      <ContactSection
                        key={`quick-contact-${creator.id}-${creator.engagement?.revision ?? 0}`}
                        creator={creator}
                        base={base}
                        writable={canEdit}
                        compact
                        onSaved={(engagement) => {
                          updateEngagementCache(
                            engagement,
                            '收件邮箱已确认，现在可以直接写信发送。',
                          );
                        }}
                      />
                    ) : (
                      <Compose
                        actorId={actorId}
                        base={base}
                        creator={creator}
                        admin={admin}
                        mailboxes={mailbox?.mailboxes ?? []}
                        savedContact={savedContact!}
                        contact={contact}
                        mailboxBlock={mailboxBlock}
                        onDraftSaved={(engagement) => {
                          updateEngagementCache(engagement, '邮件草稿已保存。');
                        }}
                        onSent={() => {
                          setComposing(false);
                          refresh(
                            '邮件已加入发送队列，可在下方查看或取消排期。',
                          );
                        }}
                      />
                    )}
                  </div>
                )}

                {!messages?.length ? (
                  <div className="rounded-md border bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground">
                    还没有给这位创作者发过邮件。
                    {canEdit && !creator.unsubscribed && !composing && (
                      <Button
                        variant="link"
                        size="sm"
                        className="ml-1 h-auto px-1 text-xs"
                        onClick={() => setComposing(true)}
                      >
                        现在写一封
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {messages.map((mail) => {
                      const matchedMailbox = mailbox?.mailboxes?.find(
                        (item) =>
                          item.enabled &&
                          item.provider === mail.provider &&
                          item.address === mail.mailbox,
                      );
                      const isCurrentMailbox = Boolean(
                        matchedMailbox ??
                        (mail.provider === 'resend' &&
                          mailbox?.addresses.includes(mail.mailbox)),
                      );
                      return (
                        <MailRecord
                          key={mail.id}
                          base={base}
                          creatorName={creator.name}
                          mail={mail}
                          admin={admin && canEdit}
                          writable={canEdit}
                          currentMailbox={isCurrentMailbox}
                          mailboxPaused={Boolean(
                            matchedMailbox?.paused ?? mailbox?.paused,
                          )}
                          followups={messages.filter(
                            (item) =>
                              item.parentId === mail.id && !item.replyToReplyId,
                          )}
                          replies={
                            replies?.filter(
                              (reply) => reply.rootId === mail.id,
                            ) ?? []
                          }
                          onChange={refresh}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === 'contact' && (
              <ContactSection
                key={`contact-${creator.id}-${creator.engagement?.revision ?? 0}`}
                creator={creator}
                base={base}
                writable={canEdit}
                onSaved={(engagement) => {
                  updateEngagementCache(engagement, '联系资料已保存。');
                }}
              />
            )}

            {tab === 'cooperation' && (
              <CooperationSection
                key={`coop-${creator.id}-${creator.engagement?.revision ?? 0}`}
                creator={creator}
                base={base}
                writable={canEdit}
                onSaved={(engagement) => {
                  updateEngagementCache(engagement, '合作进展已保存。');
                }}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
  return modal ? (
    <dialog
      ref={dialogRef}
      aria-labelledby={detailTitleId}
      onClose={onClose}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto overscroll-contain rounded-lg bg-card p-0 text-foreground shadow-lg backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/50"
    >
      {content}
    </dialog>
  ) : (
    content
  );
}

function DeleteCreatorButton({
  base,
  creator,
  onDeleted,
}: {
  base: string;
  creator: Creator;
  onDeleted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();
  const remove = useMutation({
    mutationFn: () =>
      api(`${base}/creators/${encodeURIComponent(creator.id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      dialog.current?.close();
      onDeleted();
    },
  });
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground hover:text-status-danger-fg"
        onClick={() => {
          remove.reset();
          dialog.current?.showModal();
        }}
      >
        删除
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        aria-describedby={description}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm overscroll-contain rounded-lg border bg-card p-4 text-foreground backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/50"
        onCancel={(event) => {
          if (remove.isPending) event.preventDefault();
        }}
      >
        <h3 id={title} className="text-sm font-semibold">
          删除创作者
        </h3>
        <p
          id={description}
          className="mt-2 break-words text-sm text-muted-foreground"
        >
          删除「{creator.name || creator.link}
          」后，该创作者将从资源库移除，后续待发邮件会停止，历史邮件仍可回查。
        </p>
        {remove.error && (
          <p role="alert" className="mt-2 text-xs text-status-danger-fg">
            {remove.error.message}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button
            autoFocus
            variant="outline"
            disabled={remove.isPending}
            onClick={() => dialog.current?.close()}
          >
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? '删除中…' : '确认删除'}
          </Button>
        </div>
      </dialog>
    </>
  );
}

type TemplateListResponse = {
  randomTemplateId: MagicTattooTemplateId;
  templates: OutreachMailTemplate[];
};

export function TemplateLibrary({
  actorId,
  supportsTemplates,
  base,
  onClose,
}: {
  actorId?: string;
  supportsTemplates: boolean;
  base: string;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<
    MagicTattooTemplateId | 'personal'
  >(supportsTemplates ? 'partnership' : 'personal');
  const mine = selectedId === 'personal' && !!actorId;
  const editor = usePersonalTemplate(base, actorId ?? '', mine);
  const [previewMode, setPreviewMode] = useState<'html' | 'text'>('html');
  const templatesQuery = useQuery({
    queryKey: ['outreach-mail-templates', base],
    enabled: supportsTemplates,
    queryFn: () => api<TemplateListResponse>(`${base}/mail-templates`),
  });
  const list = templatesQuery.data?.templates ?? [];
  const active = list.find((item) => item.id === selectedId) ?? list[0];

  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
      aria-label="邮件模板库"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">邀约邮件模板</h3>
          <p className="text-xs text-muted-foreground">
            {supportsTemplates && '4 套 HTML 品牌模板可随机抽选或指定。'}
            {actorId && '我的模板可用于单封和批量发信。'}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          收起模板
        </Button>
      </div>
      {templatesQuery.isLoading && <Loading />}
      {templatesQuery.error && (
        <ErrorState
          error={templatesQuery.error}
          retry={() => void templatesQuery.refetch()}
        />
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {list.map((item) => (
          <Button
            key={item.id}
            type="button"
            size="sm"
            variant={!mine && active?.id === item.id ? 'default' : 'outline'}
            onClick={() => setSelectedId(item.id)}
          >
            {item.name}
          </Button>
        ))}
        {actorId && (
          <Button
            type="button"
            size="sm"
            variant={mine ? 'default' : 'outline'}
            onClick={() => setSelectedId('personal')}
          >
            我的自定义模板
          </Button>
        )}
        {!mine && active && (
          <div className="ml-auto flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={previewMode === 'html' ? 'secondary' : 'ghost'}
              onClick={() => setPreviewMode('html')}
            >
              渲染效果
            </Button>
            <Button
              type="button"
              size="sm"
              variant={previewMode === 'text' ? 'secondary' : 'ghost'}
              onClick={() => setPreviewMode('text')}
            >
              纯文本
            </Button>
          </div>
        )}
      </div>
      {mine && <PersonalEditor editor={editor} />}
      {!mine && active && (
        <>
          <div className="space-y-1 rounded-md bg-muted/40 px-3 py-2 text-xs">
            <p className="text-muted-foreground">{active.description}</p>
            <p className="font-medium text-foreground">
              主题：{active.subject}
            </p>
          </div>
          {previewMode === 'html' ? (
            <iframe
              sandbox=""
              srcDoc={active.html}
              title={`模板预览：${active.name}`}
              className="h-[420px] w-full rounded-md border bg-white"
            />
          ) : (
            <pre className="max-h-[420px] overflow-auto rounded-md border bg-muted/20 p-3 font-sans text-xs whitespace-pre-wrap text-foreground">
              {active.body}
            </pre>
          )}
        </>
      )}
    </section>
  );
}

function Compose({
  actorId,
  base,
  creator,
  admin,
  mailboxes,
  savedContact,
  contact,
  mailboxBlock,
  onDraftSaved,
  onSent,
}: {
  actorId?: string;
  base: string;
  creator: Creator;
  admin: boolean;
  mailboxes: OutreachMailboxItem[];
  savedContact: string;
  contact?: string;
  mailboxBlock?: string;
  onDraftSaved: (record: CreatorEngagement) => void;
  onSent: () => void;
}) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const canSend = !!contact;
  const [selectedMailbox, setSelectedMailbox] = useState('');
  const sendableMailboxes = mailboxes.filter(
    (item) =>
      item.enabled &&
      item.status === 'connected' &&
      !item.paused &&
      item.dailyLimit > 0,
  );
  const [automatic, setAutomatic] = useState(false);
  const [scheduleMode, setScheduleMode] = useState<
    'eastern_random' | 'immediate'
  >('eastern_random');
  const easternWindowSummary = OUTREACH_SEND_WINDOWS.map(
    (item) => `${item.label} ${item.start}–${item.end}`,
  ).join(' / ');
  const supportsTemplates = base.toLowerCase() === '/outreach/magictattoo';
  const { personal, rendered } = usePersonalTemplate(
    base,
    actorId ?? '',
    !!actorId,
    creator.name,
  );
  const [mode, setMode] = useState<'template' | 'custom'>(
    supportsTemplates ? 'template' : 'custom',
  );
  const [selection, setSelection] = useState<'random' | MagicTattooTemplateId>(
    'random',
  );
  const [previewMode, setPreviewMode] = useState<'html' | 'text'>('html');
  const [manualSubject, setManualSubject] = useState(
    creator.engagement?.draft?.subject ?? '',
  );
  const [manualBody, setManualBody] = useState(
    creator.engagement?.draft?.body ?? '',
  );
  const [draftError, setDraftError] = useState('');

  const templatesQuery = useQuery({
    queryKey: ['outreach-mail-templates', base, creator.id, key],
    queryFn: () =>
      api<TemplateListResponse>(
        `${base}/mail-templates?creatorId=${encodeURIComponent(creator.id)}&key=${encodeURIComponent(key)}`,
      ),
    enabled: supportsTemplates && mode === 'template',
  });

  const templateList = templatesQuery.data?.templates ?? [];
  const effectiveTemplateId =
    selection === 'random' ? templatesQuery.data?.randomTemplateId : selection;
  const activeTemplate = templateList.find(
    (item) => item.id === effectiveTemplateId,
  );

  const saveDraft = useMutation({
    mutationFn: (input: CreatorEngagement) =>
      api<CreatorEngagement>(`${base}/creators/${creator.id}/engagement`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: onDraftSaved,
  });

  const send = useMutation({
    mutationFn: (input: FormData) =>
      post(base + '/messages', {
        mailbox: selectedMailbox || undefined,
        recipient: input.get('recipient'),
        subject: input.get('subject'),
        body: input.get('body'),
        templatePool:
          mode === 'template' && selection === 'random'
            ? 'magictattoo'
            : undefined,
        templateId:
          mode === 'template' && selection !== 'random' ? selection : undefined,
        confirmed: canSend && input.get('approve') === 'on',
        scheduleMode,
        followupPlan:
          canSend && automatic
            ? {
                mode: 'eastern_random' as const,
                first: input.get('first'),
                second: input.get('second'),
                weekdaysOnly: input.get('weekdaysOnly') === 'on',
              }
            : undefined,
        key,
        creatorId: creator.id,
      }),
    onSuccess: onSent,
  });

  function handleSaveDraft() {
    const subject = (
      mode === 'template' ? (activeTemplate?.subject ?? '') : manualSubject
    ).trim();
    const body = (
      mode === 'template' ? (activeTemplate?.body ?? '') : manualBody
    ).trim();
    if (!subject && !body) {
      setDraftError('请先输入主题或正文再保存草稿');
      return;
    }
    const record = creator.engagement;
    const parsed = creatorEngagementInput.safeParse({
      revision: record?.revision ?? 0,
      contact: record?.contact ?? null,
      draft: { subject, body },
      cooperation: record?.cooperation ?? null,
    });
    if (!parsed.success) {
      setDraftError('主题最多 120 字，正文最多 10000 字');
      return;
    }
    setDraftError('');
    saveDraft.mutate(parsed.data);
  }

  function switchToCustomFromTemplate() {
    if (activeTemplate) {
      setManualSubject(activeTemplate.subject);
      setManualBody(activeTemplate.body);
    }
    setMode('custom');
  }

  const readyToSend =
    canSend &&
    !send.isPending &&
    (mode === 'custom' || Boolean(activeTemplate));

  return (
    <form
      method="post"
      aria-label="建联邮件"
      className="space-y-3 rounded-md border bg-muted/20 p-3 text-[13px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (readyToSend) send.mutate(new FormData(event.currentTarget));
      }}
    >
      {mailboxBlock && (
        <p
          role="status"
          className="rounded-md bg-status-warning-bg px-2.5 py-1.5 text-xs text-status-warning-fg"
        >
          暂不能发送正式邀约：{mailboxBlock}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs">
          <span className="text-muted-foreground">收件人：</span>
          <span className="font-medium break-all text-foreground">
            {savedContact}
          </span>
          <input type="hidden" name="recipient" value={savedContact} />
        </div>
      </div>

      {sendableMailboxes.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label
            className="shrink-0 font-medium"
            htmlFor="outreach-sender-mailbox"
          >
            发件邮箱
          </label>
          <select
            id="outreach-sender-mailbox"
            value={selectedMailbox}
            onChange={(event) => setSelectedMailbox(event.target.value)}
            disabled={send.isPending}
            className="h-8 min-w-56 flex-1 rounded-md border border-input bg-card px-2.5 text-xs"
          >
            <option value="">
              自动轮询均衡分配（推荐 · 共 {sendableMailboxes.length}{' '}
              个可用邮箱）
            </option>
            {sendableMailboxes.map((item) => (
              <option key={item.address} value={item.address}>
                {item.address}（
                {item.provider === 'gmail' ? 'Google' : 'Resend'} · 今日{' '}
                {item.sentToday}/{item.dailyLimit}）
              </option>
            ))}
          </select>
        </div>
      )}

      {actorId && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={
              !personal.data?.saved || personal.isError || send.isPending
            }
            onClick={() => {
              if (
                (manualSubject || manualBody) &&
                !window.confirm('用我的模板替换当前自定义主题和正文？')
              )
                return;
              setManualSubject(rendered.subject);
              setManualBody(rendered.body);
              setMode('custom');
              setDraftError('');
            }}
          >
            套用我的模板
          </Button>
          {personal.error ? (
            <Button
              size="sm"
              type="button"
              variant="ghost"
              onClick={() => void personal.refetch()}
            >
              模板加载失败，重试
            </Button>
          ) : (
            <span className="text-muted-foreground">
              {personal.isLoading
                ? '正在加载…'
                : personal.data?.saved
                  ? '自动填入姓名，可继续编辑，不修改原模板。'
                  : '请先在「资源库 → 查看邮件模板」保存我的自定义模板。'}
            </span>
          )}
        </div>
      )}
      {supportsTemplates && (
        <div className="flex flex-wrap items-center gap-2 border-b pb-2.5">
          <div
            role="group"
            aria-label="写信方式"
            className="inline-flex rounded-md border bg-card p-0.5"
          >
            <button
              type="button"
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                mode === 'template'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setMode('template')}
            >
              HTML 模板（推荐）
            </button>
            <button
              type="button"
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                mode === 'custom'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setMode('custom')}
            >
              自定义正文
            </button>
          </div>
          {mode === 'template' && activeTemplate && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto text-xs"
              onClick={switchToCustomFromTemplate}
            >
              基于此模板自定义修改
            </Button>
          )}
        </div>
      )}

      {mode === 'template' && supportsTemplates ? (
        <div className="space-y-2.5">
          {templatesQuery.isPending && <Loading />}
          {templatesQuery.error && (
            <p role="alert" className="text-xs text-status-danger-fg">
              {templatesQuery.error.message}
            </p>
          )}
          {!!templateList.length && activeTemplate && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={selection === 'random' ? 'default' : 'outline'}
                  onClick={() => setSelection('random')}
                >
                  随机抽一套
                </Button>
                {templateList.map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    size="sm"
                    variant={selection === item.id ? 'default' : 'outline'}
                    onClick={() => setSelection(item.id)}
                  >
                    {item.name}
                  </Button>
                ))}
                {selection === 'random' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-xs"
                    onClick={() => setKey(crypto.randomUUID())}
                  >
                    换一套
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="info">
                      {selection === 'random'
                        ? `随机抽中：${activeTemplate.name}`
                        : `已选模板：${activeTemplate.name}`}
                    </Badge>
                    <span className="text-muted-foreground">
                      {activeTemplate.description}
                    </span>
                  </div>
                  <p className="font-medium break-all text-foreground">
                    主题：{activeTemplate.subject}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant={previewMode === 'html' ? 'secondary' : 'ghost'}
                    onClick={() => setPreviewMode('html')}
                  >
                    渲染预览
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={previewMode === 'text' ? 'secondary' : 'ghost'}
                    onClick={() => setPreviewMode('text')}
                  >
                    纯文本
                  </Button>
                </div>
              </div>

              {previewMode === 'html' ? (
                <iframe
                  sandbox=""
                  srcDoc={activeTemplate.html}
                  title={`邮件模板预览：${activeTemplate.name}`}
                  className="h-[380px] w-full rounded-md border bg-white"
                />
              ) : (
                <pre className="max-h-[380px] overflow-auto rounded-md border bg-card p-3 font-sans text-xs whitespace-pre-wrap text-foreground">
                  {activeTemplate.body}
                </pre>
              )}

              <input
                type="hidden"
                name="subject"
                value={activeTemplate.subject}
              />
              <input type="hidden" name="body" value={activeTemplate.body} />
            </>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-1">
            <label
              className="block text-xs font-medium"
              htmlFor="outreach-subject"
            >
              主题
            </label>
            <Input
              id="outreach-subject"
              name="subject"
              required
              maxLength={120}
              placeholder="输入邮件主题"
              value={manualSubject}
              onChange={(event) => setManualSubject(event.target.value)}
            />
          </div>

          <div className="space-y-1">
            <label
              className="block text-xs font-medium"
              htmlFor="outreach-body"
            >
              正文
            </label>
            <Textarea
              id="outreach-body"
              name="body"
              required
              rows={6}
              maxLength={10000}
              placeholder="输入邮件正文"
              value={manualBody}
              onChange={(event) => setManualBody(event.target.value)}
            />
          </div>
        </>
      )}

      {contact && (
        <div className="space-y-1.5 rounded-md border bg-card px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium">发送时间</span>
            <div
              role="group"
              aria-label="发送时间策略"
              className="inline-flex rounded-md border bg-muted/30 p-0.5"
            >
              <button
                type="button"
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  scheduleMode === 'eastern_random'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => setScheduleMode('eastern_random')}
              >
                美东时段随机发（推荐）
              </button>
              <button
                type="button"
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  scheduleMode === 'immediate'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => setScheduleMode('immediate')}
              >
                立即发送
              </button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {scheduleMode === 'eastern_random'
              ? `系统将自动在 ${easternWindowSummary} 中随机选取发送时间（按美东时间 EST/EDT 换算）。`
              : '提交后立即进入发送队列，由 Worker 尽快发出。'}
          </p>
        </div>
      )}

      {admin && contact && (
        <details className="rounded-md border bg-card px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium">
            自动跟进设置（可选）
          </summary>
          <div className="mt-2 space-y-2">
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={automatic}
                onChange={(event) => setAutomatic(event.target.checked)}
              />
              未收到回复时自动同线程跟进两次（第 3 天 & 第 7 天）
            </label>
            {automatic && (
              <div className="grid gap-2 pt-1 text-xs">
                <p className="rounded-md bg-muted/40 px-2.5 py-1.5 text-muted-foreground">
                  跟进发送时间同样在 {easternWindowSummary} 中随机选择。
                </p>
                <label className="flex items-center gap-2">
                  <input name="weekdaysOnly" type="checkbox" />
                  仅周一至周五跟进
                </label>
                <label className="grid gap-1">
                  首次跟进正文
                  <Textarea name="first" required maxLength={10000} />
                </label>
                <label className="grid gap-1">
                  最后一次跟进正文
                  <Textarea name="second" required maxLength={10000} />
                </label>
              </div>
            )}
          </div>
        </details>
      )}

      {contact && (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" name="approve" required />
          我已确认收件人地址与邮件内容无误
        </label>
      )}

      {(send.error || saveDraft.error || draftError) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {send.error?.message || saveDraft.error?.message || draftError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!readyToSend}>
          {send.isPending
            ? '发送中…'
            : canSend
              ? scheduleMode === 'eastern_random'
                ? '确认按美东时段随机发送'
                : '确认立即发送正式邀约'
              : '暂不可发送'}
        </Button>
        {mode === 'custom' && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saveDraft.isPending}
            onClick={handleSaveDraft}
          >
            {saveDraft.isPending ? '保存中…' : '存为草稿'}
          </Button>
        )}
      </div>
    </form>
  );
}

function RevokeButton({
  base,
  mail,
  onChange,
}: {
  base: string;
  mail: OutreachMessage;
  onChange: (message: string) => void;
}) {
  const revoke = useMutation({
    mutationFn: () =>
      post(`${base}/messages/${mail.id}/revoke-unsubscribe`, {}),
    onSuccess: () => onChange('已撤销退订。仍在队列中的邮件会按原计划处理。'),
  });
  return (
    <>
      <SubscriptionConfirm
        recipient={mail.recipient}
        revoke
        disabled={revoke.isPending}
        onConfirm={() => revoke.mutate()}
      />
      {revoke.error && (
        <span role="alert" className="text-xs text-status-danger-fg">
          {revoke.error.message}
        </span>
      )}
    </>
  );
}

function MailRecord({
  base,
  creatorName,
  mail,
  admin,
  writable,
  currentMailbox,
  mailboxPaused,
  followups,
  replies,
  onChange,
}: {
  base: string;
  creatorName: string;
  mail: OutreachMessage;
  admin: boolean;
  writable: boolean;
  currentMailbox: boolean;
  mailboxPaused: boolean;
  followups: OutreachMessage[];
  replies: OutreachReply[];
  onChange: (message: string) => void;
}) {
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [action, setAction] = useState<
    | 'cancel'
    | 'send-now'
    | 'followup'
    | 'unsubscribe'
    | 'retry'
    | 'stop-followups'
  >();
  const first = followups.find((message) => message.followupStep === 1);
  const second = followups.find((message) => message.followupStep === 2);
  const nextStep = !first ? 1 : first.status === 'sent' && !second ? 2 : null;
  const operation = useMutation({
    mutationFn: ({ kind, body }: { kind: string; body: object }) =>
      post(`${base}/messages/${mail.id}/${kind}`, body),
    onSuccess: (_, { kind }) => {
      setAction(undefined);
      onChange(
        kind === 'cancel'
          ? '已取消这封待发邮件，可随时重新换模板或重新排期发送。'
          : kind === 'send-now'
            ? '已改为立即发送，Worker 将在约 15 秒内发出。'
            : kind === 'unsubscribe'
              ? '已登记退订，发件池将停止向此地址发送。'
              : kind === 'retry'
                ? '已申请重试，Worker 将重新检查发送条件。'
                : kind === 'stop-followups'
                  ? '此邀约的自动跟进已停止。'
                  : '已安排同线程跟进。',
      );
    },
  });
  function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (nextStep === null) return;
    const form = new FormData(event.currentTarget);
    operation.mutate({
      kind: 'followup',
      body: {
        step: nextStep,
        body: form.get('body'),
        sendAt: new Date(String(form.get('when'))).toISOString(),
      },
    });
  }
  const followupLabel =
    second?.status === 'sent'
      ? '自动跟进已完成'
      : replies.length
        ? '自动跟进已停止（收到回复）'
        : mail.unsubscribed
          ? '自动跟进已停止（退订）'
          : mail.followupsStoppedAt ||
              mail.status === 'stopped' ||
              followups.some((f) => f.status === 'stopped')
            ? '自动跟进已停止'
            : null;
  const showRetry =
    admin && currentMailbox && mail.status === 'failed' && !mail.unsubscribed;
  return (
    <article className="min-w-0 space-y-2 rounded-md border p-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={mailStatus[mail.status][1]}>
          {mailStatus[mail.status][0]}
        </Badge>
        {mail.unsubscribed && <Badge variant="danger">收件人已退订</Badge>}
        {mail.unsubscribed && admin && (
          <RevokeButton base={base} mail={mail} onChange={onChange} />
        )}
        {mail.replyToReplyId ? (
          <Badge variant="info">同线程回复</Badge>
        ) : (
          mail.parentId && (
            <Badge variant="info">第 {mail.followupStep} 次跟进</Badge>
          )
        )}
        {mail.templateId && (
          <Badge variant="info">
            {templateNames[mail.templateId] ?? mail.templateId}
          </Badge>
        )}
        {mail.automaticFollowups && (
          <Badge variant={followupLabel ? 'neutral' : 'info'}>
            {followupLabel ?? '自动跟进已配置'}
          </Badge>
        )}
        <h4 className="min-w-0 font-medium break-all">{mail.subject}</h4>
      </div>
      <p className="text-xs break-all text-muted-foreground tabular-nums">
        收件人：{mail.recipient} · {mail.sentAt ? '发送于' : '计划发送于'}{' '}
        {dateTime(mail.sentAt ?? mail.sendAt)} · 发件人：{mail.mailbox}
      </p>
      {mail.error && (
        <p className="text-xs text-status-warning-fg">{mail.error}</p>
      )}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          查看邮件正文
        </summary>
        <p className="mt-1 whitespace-pre-wrap break-words">{mail.body}</p>
        <MailFiles base={base} files={mail.attachments} />
      </details>
      {replies.map((reply) => {
        const isReplying = replyingToId === reply.id;
        const replyBlockedReason = mail.unsubscribed
          ? '此联系人已退订，无法再发送回复。'
          : !currentMailbox
            ? '原发件邮箱已停用或不在当前发件池中。'
            : mailboxPaused
              ? '原发件邮箱已暂停，请在顶部恢复后再回复。'
              : null;
        return (
          <div key={reply.id} className="border-t pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Badge variant="success">已收到回复</Badge>
                <IntentBadges reply={reply} base={base} writable={writable} />
                {reply.category && (
                  <Badge
                    variant={
                      reply.category === '退订' || reply.category === '拒绝'
                        ? 'danger'
                        : 'neutral'
                    }
                  >
                    {reply.category}
                  </Badge>
                )}
                <span className="min-w-0 text-xs break-all text-muted-foreground tabular-nums">
                  {reply.sender} · {dateTime(reply.receivedAt)}
                </span>
              </div>
              {writable && (
                <Button
                  type="button"
                  size="sm"
                  variant={isReplying ? 'secondary' : 'outline'}
                  className="h-7 px-2 text-xs"
                  onClick={() => setReplyingToId(isReplying ? null : reply.id)}
                >
                  <CornerUpLeft className="h-3.5 w-3.5" />
                  {isReplying ? '收起回复' : '同线程回复'}
                </Button>
              )}
            </div>
            {reply.original?.truncated && (
              <p className="text-xs text-muted-foreground">
                原文较长，仅展示已保存内容。
              </p>
            )}
            <RenderedEmail
              html={reply.original?.html}
              text={reply.original?.text || reply.body}
            />
            <MailFiles base={base} files={reply.attachments} />
            {writable && (
              <SyncAttachments
                base={base}
                id={reply.id}
                state={reply.attachmentSync}
              />
            )}
            {isReplying && writable && (
              <ReplyComposer
                base={base}
                replyId={reply.id}
                creatorName={creatorName}
                mailbox={mail.mailbox}
                provider={mail.provider}
                recipient={reply.sender}
                defaultSubject={reply.subject || mail.subject}
                blockedReason={replyBlockedReason}
                compact
                onCancel={() => setReplyingToId(null)}
                onSent={(result) => {
                  setReplyingToId(null);
                  onChange(
                    `回复已加入优先发送队列（${result.mailbox} → ${result.recipient}），Worker 将在约 15 秒内同线程发出。`,
                  );
                }}
              />
            )}
          </div>
        );
      })}
      {writable && (
        <div className="flex flex-wrap gap-2">
          {mail.status === 'queued' && (
            <>
              <Button
                disabled={mail.unsubscribed}
                variant="outline"
                size="sm"
                onClick={() => setAction('send-now')}
              >
                立即发送
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-status-danger-fg hover:text-status-danger-fg"
                onClick={() => setAction('cancel')}
              >
                取消发送
              </Button>
            </>
          )}
          {admin && mail.automaticFollowups && !followupLabel && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAction('stop-followups')}
            >
              停止自动跟进
            </Button>
          )}
          {!mail.parentId &&
            !mail.automaticFollowups &&
            currentMailbox &&
            mail.status === 'sent' &&
            !mail.unsubscribed &&
            nextStep !== null &&
            !replies.length && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAction('followup')}
              >
                安排第 {nextStep} 次跟进
              </Button>
            )}
          {!mail.parentId && mail.status !== 'queued' && !mail.unsubscribed && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAction('unsubscribe')}
            >
              登记退订
            </Button>
          )}
          {showRetry && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAction('retry')}
            >
              申请重试
            </Button>
          )}
        </div>
      )}
      {action === 'followup' && (
        <form className="grid gap-2" onSubmit={schedule}>
          <label className="grid gap-1 text-xs">
            发送时间（本地时间）
            <Input type="datetime-local" name="when" required />
          </label>
          <label className="grid gap-1 text-xs">
            跟进正文
            <Textarea name="body" required maxLength={10000} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={operation.isPending}>
              确认安排
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setAction(undefined)}
            >
              取消
            </Button>
          </div>
        </form>
      )}
      {action === 'stop-followups' && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            停止此邀约待发的自动跟进。首封邀约仍按原计划处理。
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={operation.isPending}
              onClick={() => operation.mutate({ kind: action, body: {} })}
            >
              确认停止跟进
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setAction(undefined)}
            >
              取消
            </Button>
          </div>
        </div>
      )}
      {(action === 'cancel' ||
        action === 'send-now' ||
        action === 'unsubscribe' ||
        action === 'retry') && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {action === 'cancel'
              ? '该邮件将标记为「已停发」。如果首封尚未发送，可以更换模板或重新排期。'
              : action === 'send-now'
                ? '将计划发送时间改为现在，Worker 将在约 15 秒内立即发出。'
                : action === 'unsubscribe'
                  ? '退订后将停止向此地址发送所有建联邮件。'
                  : 'Worker 将复查权限、回复和退订后重试。'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={action === 'cancel' ? 'destructive' : 'default'}
              disabled={operation.isPending}
              onClick={() => operation.mutate({ kind: action, body: {} })}
            >
              {action === 'cancel'
                ? '确认取消发送'
                : action === 'send-now'
                  ? '确认立即发送'
                  : action === 'unsubscribe'
                    ? '确认退订'
                    : '确认重试'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setAction(undefined)}
            >
              取消
            </Button>
          </div>
        </div>
      )}
      {operation.error && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {operation.error.message}
        </p>
      )}
    </article>
  );
}
