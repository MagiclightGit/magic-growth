import { IntentBadges } from './intent-badges';
import { SubscriptionConfirm } from './subscription-confirm';
import { useMemo, useRef, useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Mail,
  RefreshCw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import {
  formatCountryLabel,
  formatReplySubject,
  replyCategory,
  type OutreachInboxDetail,
  type OutreachInboxItem,
  type OutreachStatus,
  type ReplyCategory,
} from '@guangmo/contracts';
import { EmptyState, ErrorState, Loading } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { api, dateTime, post } from '@/lib/api';
import { RenderedEmail } from './outreach-mail-preview';
import { MailFiles, SyncAttachments } from './mail-files';
import { ReplyComposer, type ReplyDraft } from './outreach-reply-composer';

type InboxFilter = 'all' | 'unreplied' | 'interested' | 'replied' | 'mine';

const categoryVariant = (
  category: ReplyCategory | null,
): 'success' | 'info' | 'danger' | 'warning' | 'neutral' => {
  if (!category) return 'neutral';
  if (category === '有意向') return 'success';
  if (category === '询价' || category === '需要信息') return 'info';
  if (category === '拒绝' || category === '退订') return 'danger';
  return 'neutral';
};

const replyDeliveryMeta: Record<
  OutreachStatus,
  readonly [string, 'warning' | 'info' | 'success' | 'neutral' | 'danger']
> = {
  queued: ['待发送', 'warning'],
  sending: ['正在发送', 'info'],
  sent: ['已发送', 'success'],
  stopped: ['已停发', 'neutral'],
  failed: ['发送失败', 'danger'],
  uncertain: ['待核对', 'warning'],
};

function rowReplyStatus(row: OutreachInboxItem): {
  label: string;
  variant: 'warning' | 'info' | 'success' | 'danger' | 'neutral';
  isUnreplied: boolean;
} {
  const latest = row.latestOperatorReply;
  if (!latest) {
    return { label: '待回复', variant: 'warning', isUnreplied: true };
  }
  if (latest.status === 'queued' || latest.status === 'sending') {
    return { label: '回复发送中', variant: 'info', isUnreplied: false };
  }
  if (latest.status === 'sent') {
    return { label: '已回复', variant: 'success', isUnreplied: false };
  }
  if (latest.status === 'failed') {
    return { label: '回复失败', variant: 'danger', isUnreplied: true };
  }
  if (latest.status === 'uncertain') {
    return { label: '待核对', variant: 'warning', isUnreplied: false };
  }
  return { label: '待回复', variant: 'warning', isUnreplied: true };
}

export function OutreachInbox({
  base,
  onCreator,
  actorId,
  admin = false,
  decisions = false,
}: {
  base: string;
  onCreator: (id: string) => void;
  actorId?: string;
  admin?: boolean;
  decisions?: boolean;
}) {
  const client = useQueryClient();
  const queryKey = ['outreach-inbox', base, decisions];
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [countryFilter, setCountryFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const reader = useRef<HTMLDivElement>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ReplyDraft>>({});
  const [notice, setNotice] = useState('');

  const inbox = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (pageParam) params.set('before', pageParam);
      if (decisions) params.set('view', 'decisions');
      return api<OutreachInboxItem[]>(`${base}/inbox?${params}`);
    },
    initialPageParam: '',
    getNextPageParam: (page) =>
      page.length === 50 ? page.at(-1)?.id : undefined,
    refetchInterval: 10000,
  });

  const rows = useMemo(() => inbox.data?.pages.flat() ?? [], [inbox.data]);

  const counts = useMemo(() => {
    let unreplied = 0;
    let interested = 0;
    let replied = 0;
    let mine = 0;
    for (const row of rows) {
      const status = rowReplyStatus(row);
      if (status.isUnreplied) unreplied++;
      else replied++;
      if (row.category === '有意向') interested++;
      if (actorId && row.ownerId === actorId) mine++;
    }
    return { all: rows.length, unreplied, interested, replied, mine };
  }, [actorId, rows]);

  const { inboxCountries, inboxTypes } = useMemo(() => {
    const countryMap = new Map<string, number>();
    const typeMap = new Map<string, number>();
    for (const row of rows) {
      if (row.country) {
        countryMap.set(row.country, (countryMap.get(row.country) ?? 0) + 1);
      }
      if (row.creatorType) {
        typeMap.set(row.creatorType, (typeMap.get(row.creatorType) ?? 0) + 1);
      }
    }
    return {
      inboxCountries: [...countryMap.entries()].sort((a, b) => b[1] - a[1]),
      inboxTypes: [...typeMap.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === 'unreplied' && !rowReplyStatus(row).isUnreplied)
        return false;
      if (filter === 'replied' && rowReplyStatus(row).isUnreplied) return false;
      if (filter === 'interested' && row.category !== '有意向') return false;
      if (filter === 'mine' && (!actorId || row.ownerId !== actorId))
        return false;
      if (countryFilter === '__empty__' && row.country) return false;
      if (
        countryFilter &&
        countryFilter !== '__empty__' &&
        row.country !== countryFilter
      )
        return false;
      if (typeFilter === '__empty__' && row.creatorType) return false;
      if (
        typeFilter &&
        typeFilter !== '__empty__' &&
        row.creatorType !== typeFilter
      )
        return false;
      if (!q) return true;
      return (
        row.creatorName.toLowerCase().includes(q) ||
        row.sender.toLowerCase().includes(q) ||
        row.subject.toLowerCase().includes(q) ||
        row.excerpt.toLowerCase().includes(q) ||
        row.mailbox.toLowerCase().includes(q) ||
        (row.country ?? '').toLowerCase().includes(q) ||
        (row.creatorType ?? '').toLowerCase().includes(q)
      );
    });
  }, [actorId, countryFilter, filter, rows, search, typeFilter]);

  const activeRow =
    filteredRows.find((row) => row.id === selectedId) ??
    filteredRows[0] ??
    null;

  const activeId = activeRow?.id ?? null;

  const detailQuery = useQuery({
    queryKey: ['outreach-inbox-detail', base, activeId],
    queryFn: () =>
      api<OutreachInboxDetail>(
        `${base}/inbox/${encodeURIComponent(activeId!)}`,
      ),
    enabled: Boolean(activeId),
    refetchInterval: (query) => {
      const hasInFlight = query.state.data?.thread.items.some((item) =>
        item.kind === 'inbound'
          ? ['running', 'queued'].includes(item.attachmentSync?.status ?? '')
          : item.status === 'queued' || item.status === 'sending',
      );
      return hasInFlight ? 3000 : 10000;
    },
  });

  const invalidateAll = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['outreach-inbox', base] }),
      client.invalidateQueries({ queryKey: ['outreach-inbox-detail', base] }),
      client.invalidateQueries({ queryKey: ['outreach-today', base] }),
      client.invalidateQueries({ queryKey: ['outreach-detail', base] }),
    ]);

  const review = useMutation({
    mutationFn: ({ id, category }: { id: string; category?: ReplyCategory }) =>
      api(`${base}/inbox/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(category ? { category } : {}),
      }),
    onSuccess: (_, { category }) => {
      setNotice(
        category ? `已将回信分类为「${category}」。` : '已接手该回信。',
      );
      void invalidateAll();
    },
  });

  const messageAction = useMutation({
    mutationFn: ({
      messageId,
      kind,
    }: {
      messageId: string;
      kind: 'cancel' | 'retry';
    }) => post(`${base}/messages/${encodeURIComponent(messageId)}/${kind}`, {}),
    onSuccess: (_, { kind }) => {
      setNotice(
        kind === 'cancel'
          ? '已取消该条待发回复。'
          : '已重新加入队列，Worker 将尽快重试发送。',
      );
      void invalidateAll();
    },
  });

  const detail = detailQuery.data;

  const blockedReason = !actorId
    ? '当前账号为只读权限，无法发送回复。'
    : detail?.unsubscribed
      ? '此联系人已退订，无法再发送回复。'
      : detail?.mailboxError
        ? detail.mailboxError
        : null;

  const activeDraft = activeId
    ? (drafts[activeId] ?? {
        subject:
          detail?.defaultReplySubject ??
          formatReplySubject(activeRow?.subject ?? ''),
        body: '',
      })
    : undefined;

  return (
    <section
      aria-label={decisions ? '我的决策收件箱' : '统一回信'}
      className="overflow-hidden rounded-lg border bg-card"
    >
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="mr-1 text-sm font-semibold">
            {decisions ? '我的决策收件箱' : '统一回信'}
          </h2>
          {(
            [
              { id: 'all', label: '全部', count: counts.all },
              { id: 'unreplied', label: '待回复', count: counts.unreplied },
              { id: 'interested', label: '有意向', count: counts.interested },
              { id: 'replied', label: '已回复', count: counts.replied },
              ...(actorId
                ? [{ id: 'mine', label: '我负责的', count: counts.mine }]
                : []),
            ] as { id: InboxFilter; label: string; count: number }[]
          ).map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground font-medium'
                    : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`tabular-nums ${active ? 'text-primary-foreground/85' : 'text-muted-foreground'}`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
          {rows.length > 0 && (
            <>
              <select
                aria-label="按国家筛选回信"
                value={countryFilter}
                onChange={(event) => setCountryFilter(event.target.value)}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
              >
                <option value="">全部国家</option>
                {inboxCountries.map(([code, count]) => (
                  <option key={code} value={code}>
                    {formatCountryLabel(code)} ({count})
                  </option>
                ))}
                <option value="__empty__">未填国家</option>
              </select>
              <select
                aria-label="按博主类型筛选回信"
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value)}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
              >
                <option value="">全部类型</option>
                {inboxTypes.map(([type, count]) => (
                  <option key={type} value={type}>
                    {type} ({count})
                  </option>
                ))}
                <option value="__empty__">未分类</option>
              </select>
            </>
          )}
          <div className="relative min-w-44 flex-1 sm:w-56 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索创作者、邮箱或主题…"
              aria-label="搜索回信"
              className="h-8 pl-8 pr-7 text-xs"
            />
            {search && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearch('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 border-b bg-status-info-bg px-3 py-1.5 text-xs text-status-info-fg"
        >
          <span>{notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice('')}
            className="text-status-info-fg/80 hover:text-status-info-fg"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {(review.error || messageAction.error) && (
        <p
          role="alert"
          className="border-b bg-status-danger-bg px-3 py-1.5 text-xs text-status-danger-fg"
        >
          {review.error?.message || messageAction.error?.message}
        </p>
      )}

      {inbox.isPending && (
        <div className="p-4">
          <Loading />
        </div>
      )}
      {inbox.error && (
        <div className="p-4">
          <ErrorState error={inbox.error} retry={() => void inbox.refetch()} />
        </div>
      )}
      {inbox.isSuccess && !rows.length && (
        <div className="p-4">
          <EmptyState
            title={decisions ? '暂无待处理回信' : '暂无已同步回信'}
            description={
              decisions
                ? '已接手且待分类或分类为不确定的回信会显示在这里。'
                : '发件池同步到的创作者回信会显示在这里，支持直接原线程回复。'
            }
          />
        </div>
      )}

      {rows.length > 0 && (
        <div className="grid min-h-[540px] lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[390px_minmax(0,1fr)]">
          {/* Left thread list */}
          <div
            className={`flex flex-col border-r bg-card ${
              mobileDetailOpen ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {!filteredRows.length ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                当前筛选条件下没有匹配的回信。
              </div>
            ) : (
              <ul
                className="divide-y overflow-y-auto lg:max-h-[720px]"
                aria-label="回信列表"
              >
                {filteredRows.map((row) => {
                  const selected = row.id === activeId;
                  const status = rowReplyStatus(row);
                  const hasDraft = Boolean(
                    drafts[row.id]?.body.trim() ||
                    drafts[row.id]?.files?.length,
                  );
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => {
                          reader.current?.scrollTo(0, 0);
                          setSelectedId(row.id);
                          setMobileDetailOpen(true);
                          setNotice('');
                        }}
                        className={`block w-full border-l-2 px-3 py-2.5 text-left transition-colors ${
                          selected
                            ? 'border-l-primary bg-primary/10'
                            : 'border-l-transparent hover:bg-muted/40'
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold text-foreground">
                            {row.creatorName || row.sender}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                            {dateTime(row.receivedAt)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-foreground/90">
                          {row.subject}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {row.excerpt.split(
                            /\r?\n(?:On [^\n]+ wrote:|[^\n]+写道：|> )/i,
                          )[0] || '点击查看回信原文'}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <Badge variant={status.variant}>{status.label}</Badge>
                          <Badge variant={categoryVariant(row.category)}>
                            {row.category ?? '待分类'}
                          </Badge>
                          <IntentBadges reply={row} />
                          {row.country && (
                            <Badge variant="neutral" className="text-[11px]">
                              {formatCountryLabel(row.country)}
                            </Badge>
                          )}
                          {row.creatorType && (
                            <Badge variant="info" className="text-[11px]">
                              {row.creatorType}
                            </Badge>
                          )}
                          {row.unsubscribed && (
                            <Badge variant="danger">已退订</Badge>
                          )}
                          {hasDraft && <Badge variant="info">草稿未发</Badge>}
                          <span className="ml-auto truncate text-[11px] text-muted-foreground">
                            {row.ownerName ??
                              (row.ownerId ? '已认领' : '未认领')}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {inbox.hasNextPage && (
              <div className="border-t p-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={inbox.isFetchingNextPage}
                  onClick={() => void inbox.fetchNextPage()}
                >
                  {inbox.isFetchingNextPage ? '加载中…' : '加载更多回信'}
                </Button>
              </div>
            )}
          </div>

          {/* Right conversation & reply workspace */}
          <div
            className={`min-w-0 flex-col bg-muted/15 ${
              mobileDetailOpen ? 'flex' : 'hidden lg:flex'
            }`}
          >
            {!activeRow ? (
              <div className="flex flex-1 items-center justify-center p-8 text-xs text-muted-foreground">
                从左侧选择一封回信查看全文并回复
              </div>
            ) : (
              <>
                {/* Thread header */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b bg-card px-4 py-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="-ml-2 h-7 px-1.5 lg:hidden"
                        onClick={() => setMobileDetailOpen(false)}
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        返回
                      </Button>
                      <h3 className="truncate text-sm font-semibold">
                        {activeRow.creatorName || activeRow.sender}
                      </h3>
                      <Badge variant={rowReplyStatus(activeRow).variant}>
                        {rowReplyStatus(activeRow).label}
                      </Badge>
                      {activeRow.country && (
                        <Badge variant="neutral">
                          {formatCountryLabel(activeRow.country)}
                        </Badge>
                      )}
                      {activeRow.creatorType && (
                        <Badge variant="info">{activeRow.creatorType}</Badge>
                      )}
                      {activeRow.unsubscribed && (
                        <Badge variant="danger">已退订</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                      <span className="font-mono text-[11px] break-all text-foreground/80">
                        {activeRow.sender}
                      </span>
                      <span>→</span>
                      <span className="font-mono text-[11px] break-all">
                        {activeRow.mailbox}
                      </span>
                      <Badge variant="neutral" className="text-[10px]">
                        {activeRow.provider === 'resend' ? 'Resend' : 'Google'}
                      </Badge>
                    </div>
                  </div>

                  {/* Quick triage actions */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {actorId && !activeRow.ownerId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={review.isPending}
                        onClick={() => review.mutate({ id: activeRow.id })}
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        接手
                      </Button>
                    )}

                    {actorId &&
                      (!activeRow.ownerId || activeRow.ownerId === actorId) && (
                        <>
                          <select
                            aria-label="回信分类"
                            value={activeRow.category ?? ''}
                            disabled={review.isPending}
                            onChange={(event) => {
                              const parsed = replyCategory.safeParse(
                                event.target.value,
                              );
                              if (parsed.success && parsed.data !== '退订') {
                                review.mutate({
                                  id: activeRow.id,
                                  category: parsed.data,
                                });
                              }
                            }}
                            className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground"
                          >
                            <option value="" disabled>
                              标记分类…
                            </option>
                            {activeRow.category === '退订' && (
                              <option disabled value="退订">
                                退订
                              </option>
                            )}
                            {replyCategory.options
                              .filter((cat) => cat !== '退订')
                              .map((cat) => (
                                <option key={cat} value={cat}>
                                  {cat}
                                </option>
                              ))}
                          </select>
                          {!activeRow.unsubscribed && (
                            <SubscriptionConfirm
                              key={activeRow.id}
                              recipient={activeRow.sender}
                              disabled={review.isPending}
                              onConfirm={() =>
                                review.mutate({
                                  id: activeRow.id,
                                  category: '退订',
                                })
                              }
                            />
                          )}
                        </>
                      )}

                    {activeRow.ownerId && activeRow.ownerId !== actorId && (
                      <span className="text-xs text-muted-foreground">
                        负责人：{activeRow.ownerName ?? '其他成员'}
                      </span>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onCreator(activeRow.creatorId)}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      创作者档案
                    </Button>
                  </div>
                </div>

                {/* Conversation timeline */}
                <div
                  key={`reader-${activeId}`}
                  ref={reader}
                  className="flex-1 space-y-3 overflow-y-auto p-4 lg:max-h-[460px]"
                >
                  {detailQuery.isPending && <Loading />}
                  {detailQuery.error && (
                    <ErrorState
                      error={detailQuery.error}
                      retry={() => void detailQuery.refetch()}
                    />
                  )}

                  {detail &&
                    (() => {
                      const renderItem = (
                        item: OutreachInboxDetail['thread']['items'][number],
                      ) => {
                        if (item.kind === 'inbound') {
                          const isCurrent = item.id === detail.id;
                          return (
                            <article
                              key={`in-${item.id}`}
                              className={`rounded-lg border bg-card p-3.5 shadow-xs ${
                                isCurrent
                                  ? 'border-status-success-fg/30 ring-1 ring-status-success-fg/15'
                                  : ''
                              }`}
                            >
                              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    variant={isCurrent ? 'info' : 'success'}
                                  >
                                    {isCurrent ? '当前来信' : '创作者来信'}
                                  </Badge>
                                  <IntentBadges
                                    reply={item}
                                    base={base}
                                    writable={!!actorId}
                                  />
                                  <span className="text-xs font-medium text-foreground">
                                    {item.sender}
                                  </span>
                                  {item.category && (
                                    <Badge
                                      variant={categoryVariant(item.category)}
                                    >
                                      {item.category}
                                    </Badge>
                                  )}
                                </div>
                                <span className="text-[11px] text-muted-foreground tabular-nums">
                                  {dateTime(item.at)}
                                </span>
                              </div>
                              <p className="mb-2 text-xs font-semibold text-foreground [overflow-wrap:anywhere]">
                                {item.original?.subject || item.subject}
                              </p>
                              {item.original?.truncated && (
                                <p className="mb-2 text-[11px] text-muted-foreground">
                                  邮件原文较长，以下显示已保存的正文内容。
                                </p>
                              )}
                              <RenderedEmail
                                html={item.original?.html}
                                text={item.original?.text || item.body}
                              />
                              <MailFiles base={base} files={item.attachments} />
                              {actorId && (
                                <SyncAttachments
                                  base={base}
                                  id={item.id}
                                  state={item.attachmentSync}
                                />
                              )}
                            </article>
                          );
                        }

                        const [statusLabel, statusVariant] =
                          replyDeliveryMeta[item.status];
                        return (
                          <article
                            key={`out-${item.id}`}
                            className="rounded-lg border border-primary/20 bg-primary/[0.03] p-3.5"
                          >
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-primary/10 pb-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge
                                  variant={
                                    item.kind === 'outbound_reply'
                                      ? 'info'
                                      : 'neutral'
                                  }
                                >
                                  {item.kind === 'outbound_reply'
                                    ? '团队回复'
                                    : '自动跟进'}
                                </Badge>
                                <Badge variant={statusVariant}>
                                  {item.status === 'sent' && (
                                    <CheckCircle2 className="mr-0.5 h-3 w-3" />
                                  )}
                                  {(item.status === 'queued' ||
                                    item.status === 'sending') && (
                                    <Clock className="mr-0.5 h-3 w-3" />
                                  )}
                                  {statusLabel}
                                </Badge>
                                <span className="text-xs text-muted-foreground">
                                  {item.actorName ? `${item.actorName} · ` : ''}
                                  {item.mailbox}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-muted-foreground tabular-nums">
                                  {item.sentAt
                                    ? `发送于 ${dateTime(item.sentAt)}`
                                    : `提交于 ${dateTime(item.at)}`}
                                </span>
                                {actorId && item.status === 'queued' && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-1.5 text-[11px] text-status-danger-fg hover:text-status-danger-fg"
                                    disabled={messageAction.isPending}
                                    onClick={() =>
                                      messageAction.mutate({
                                        messageId: item.id,
                                        kind: 'cancel',
                                      })
                                    }
                                  >
                                    取消发送
                                  </Button>
                                )}
                                {admin && item.status === 'failed' && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[11px]"
                                    disabled={messageAction.isPending}
                                    onClick={() =>
                                      messageAction.mutate({
                                        messageId: item.id,
                                        kind: 'retry',
                                      })
                                    }
                                  >
                                    <RefreshCw className="h-3 w-3" />
                                    重试
                                  </Button>
                                )}
                              </div>
                            </div>
                            <p className="mb-1.5 text-xs font-medium text-foreground/90 [overflow-wrap:anywhere]">
                              {item.subject}
                            </p>
                            {item.error && (
                              <p className="mb-2 rounded bg-status-warning-bg px-2 py-1 text-xs text-status-warning-fg">
                                {item.error}
                              </p>
                            )}
                            <div className="text-[13px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                              {item.body}
                            </div>
                            <MailFiles base={base} files={item.attachments} />
                          </article>
                        );
                      };
                      const current = detail.thread.items.find(
                        (item) =>
                          item.kind === 'inbound' && item.id === activeId,
                      );
                      const others = detail.thread.items
                        .filter((item) => item !== current)
                        .reverse();
                      return (
                        <>
                          {current ? (
                            renderItem(current)
                          ) : (
                            <p role="alert">未找到当前来信，请刷新后重试。</p>
                          )}
                          <details className="space-y-3">
                            <summary className="cursor-pointer rounded-md border bg-card px-3 py-2 text-xs font-medium text-primary hover:bg-muted">
                              其他往来（{others.length + 1} 封） · 最新在前
                            </summary>
                            {others.map(renderItem)}
                            <OriginalOutreachCard root={detail.thread.root} />
                          </details>
                        </>
                      );
                    })()}
                </div>

                {/* Inline reply composer */}
                {detail && activeId && (
                  <ReplyComposer
                    key={activeId}
                    base={base}
                    replyId={activeId}
                    creatorName={detail.creatorName}
                    mailbox={detail.mailbox}
                    provider={detail.provider}
                    recipient={detail.sender}
                    defaultSubject={detail.defaultReplySubject}
                    blockedReason={blockedReason}
                    draft={activeDraft}
                    onDraftChange={(next) =>
                      setDrafts((current) => ({ ...current, [activeId]: next }))
                    }
                    onSent={(result) => {
                      setDrafts((current) => {
                        const copy = { ...current };
                        delete copy[activeId];
                        return copy;
                      });
                      setNotice(
                        `回复已加入优先发送队列（${result.mailbox} → ${result.recipient}），Worker 将在约 15 秒内同线程发出。`,
                      );
                      void invalidateAll();
                    }}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function OriginalOutreachCard({
  root,
}: {
  root: OutreachInboxDetail['thread']['root'];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border bg-card/80">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-muted/40"
      >
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <Mail className="h-3.5 w-3.5 shrink-0" />
          <span className="shrink-0 font-medium text-foreground">首封邀约</span>
          <span className="truncate">{root.subject}</span>
        </span>
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {root.sentAt ? dateTime(root.sentAt) : ''}
        </span>
      </button>
      {open && (
        <div className="border-t px-3.5 py-3">
          <p className="mb-2 text-[11px] text-muted-foreground">
            发件：{root.mailbox} → 收件：{root.recipient}
          </p>
          <div className="text-xs leading-relaxed whitespace-pre-wrap text-foreground/90 [overflow-wrap:anywhere]">
            {root.body}
          </div>
        </div>
      )}
    </div>
  );
}
