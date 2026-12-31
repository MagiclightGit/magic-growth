import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  canWrite,
  creatorCountryOptions,
  creatorInput,
  creatorOutreachStatus,
  creatorTypePresets,
  formatCountryLabel,
  type Creator,
  type CreatorEnrichEmailsResult,
  type CreatorEnrichProfilesResult,
  type CreatorOutreachState,
  type CreatorOutreachStatus,
  type CreatorPoolSummary,
  type CreatorReadyIdsResult,
  type CsvBatch,
  type CsvRow,
  type OutreachBatchSendResult,
  type OutreachMailbox,
} from '@guangmo/contracts';
import {
  PageHeading,
  FilterBar,
  EmptyState,
  ErrorState,
  Loading,
} from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useProducts } from '@/features/products/product-context';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';
import { CreatorDetail, MailboxStatus, TemplateLibrary } from './outreach-mail';
import { BatchSendPanel } from './outreach-batch-send';
import { YouTubeDiscovery } from './youtube-discovery';
import { OutreachInbox } from './outreach-inbox';
import { MailPreview } from './outreach-mail-preview';
import { OutreachCapacity } from './outreach-capacity';
import { DiscoveryRules } from './discovery-rules';
import { OutreachToday } from './outreach-today';

const outreachStateMeta: Record<
  CreatorOutreachState,
  readonly [string, 'neutral' | 'warning' | 'info' | 'success' | 'danger']
> = {
  unsent: ['待首封', 'neutral'],
  queued: ['已排期', 'warning'],
  sending: ['发送中', 'info'],
  sent: ['已发送', 'success'],
  failed: ['发送失败', 'danger'],
  stopped: ['已停发', 'neutral'],
  uncertain: ['待核对', 'warning'],
};

const canStartOutreach = (state: CreatorOutreachState | undefined) =>
  state === 'unsent' || state === 'failed' || state === 'stopped';

export default function OutreachPage() {
  const { active, product } = useProducts();
  const member = useQuery(memberQuery);
  const writable =
    !!member.data &&
    canWrite(member.data.role) &&
    active.some((row) => row.id === product);
  const admin = member.data?.role === 'admin';
  const [params, setParams] = useSearchParams();
  const creatorId = params.get('creator');
  const batchId = params.get('batch');
  const viewParam = params.get('view');
  const view =
    viewParam === 'inbox' ||
    viewParam === 'capacity' ||
    viewParam === 'discovery' ||
    viewParam === 'today' ||
    viewParam === 'decisions'
      ? viewParam
      : 'creators';
  const query = (params.get('q') ?? '').slice(0, 160);
  const countryFilter = (params.get('country') ?? '').slice(0, 20);
  const creatorTypeFilter = (params.get('creatorType') ?? '').slice(0, 40);
  const contactParam = params.get('contact');
  const contactTab: 'available' | 'missing' =
    contactParam === 'missing' ? 'missing' : 'available';
  const outreachParam = creatorOutreachStatus.safeParse(
    params.get('outreachStatus'),
  );
  const outreachStatus =
    contactTab === 'available' && outreachParam.success
      ? outreachParam.data
      : '';
  const showingSent = outreachStatus === 'sent';
  const [form, setForm] = useState<
    | 'link'
    | 'csv'
    | 'youtube'
    | 'templates'
    | 'batch-send'
    | 'bulk-profile'
    | null
  >(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchResult, setBatchResult] =
    useState<OutreachBatchSendResult | null>(null);
  const [bulkCountry, setBulkCountry] = useState('');
  const [bulkCreatorType, setBulkCreatorType] = useState('');
  const supportsTemplates = product.toLowerCase() === 'magictattoo';
  const base = `/outreach/${product}`;
  const summary = useQuery({
    queryKey: ['outreach-creator-summary', base],
    queryFn: () => api<CreatorPoolSummary>(`${base}/creators/summary`),
    enabled: !!product,
    refetchInterval: 15000,
  });
  const list = useInfiniteQuery({
    queryKey: [
      'outreach-creators',
      product,
      query,
      contactTab,
      outreachStatus,
      countryFilter,
      creatorTypeFilter,
    ],
    queryFn: ({ pageParam }) => {
      const search = new URLSearchParams();
      if (pageParam) search.set('before', pageParam);
      if (query) search.set('q', query);
      if (!showingSent) search.set('contact', contactTab);
      if (outreachStatus) search.set('outreachStatus', outreachStatus);
      if (countryFilter) search.set('country', countryFilter);
      if (creatorTypeFilter) search.set('creatorType', creatorTypeFilter);
      return api<Creator[]>(`${base}/creators?${search}`);
    },
    initialPageParam: '',
    getNextPageParam: (page) =>
      page.length === 50 ? page.at(-1)?.id : undefined,
    enabled: !!product && view === 'creators',
    refetchInterval: 15000,
  });
  const readyIdsQuery = useQuery({
    queryKey: [
      'outreach-ready-ids',
      product,
      query,
      countryFilter,
      creatorTypeFilter,
    ],
    queryFn: () => {
      const search = new URLSearchParams();
      if (query) search.set('q', query);
      if (countryFilter) search.set('country', countryFilter);
      if (creatorTypeFilter) search.set('creatorType', creatorTypeFilter);
      return api<CreatorReadyIdsResult>(`${base}/creators/ready-ids?${search}`);
    },
    enabled:
      !!product &&
      writable &&
      view === 'creators' &&
      contactTab === 'available' &&
      !showingSent,
    refetchInterval: 15000,
  });
  const mailbox = useQuery({
    queryKey: ['outreach-mailbox'],
    queryFn: () => api<OutreachMailbox>('/outreach/mailbox'),
    refetchInterval: 10000,
  });
  const batch = useQuery({
    queryKey: ['outreach-batch', product, batchId],
    queryFn: () =>
      api<CsvBatch>(`${base}/batches/${encodeURIComponent(batchId ?? '')}`),
    enabled: !!product && !!batchId && view === 'creators',
  });
  const client = useQueryClient();
  useEffect(() => {
    if (!product) return;
    const stream = new EventSource(
      `/api/outreach/${encodeURIComponent(product)}/message-events`,
    );
    const refreshMailState = () => {
      void client.invalidateQueries({
        queryKey: ['outreach-creators', product],
      });
      void client.invalidateQueries({
        queryKey: ['outreach-creator-summary', base],
      });
      void client.invalidateQueries({ queryKey: ['outreach-detail', base] });
      void client.invalidateQueries({ queryKey: ['outreach-today', base] });
      void client.invalidateQueries({ queryKey: ['outreach-inbox', base] });
      void client.invalidateQueries({
        queryKey: ['outreach-inbox-detail', base],
      });
      void client.invalidateQueries({ queryKey: ['outreach-mailbox'] });
    };
    stream.addEventListener('messages-changed', refreshMailState);
    stream.onopen = refreshMailState;
    return () => stream.close();
  }, [base, client, product]);
  function showDetail(key: 'creator' | 'batch', id?: string) {
    const inboxDetail =
      key === 'creator' && (view === 'inbox' || view === 'decisions');
    const next = new URLSearchParams(params);
    next.delete('batch');
    next.delete('creator');
    if (id) next.set(key, id);
    setParams(next, { preventScrollReset: inboxDetail });
    setForm(null);
    if (!inboxDetail) window.scrollTo(0, 0);
  }
  function changeView(value: string, nextContactTab?: 'available' | 'missing') {
    const next = new URLSearchParams(params);
    if (value === 'creators') next.delete('view');
    else next.set('view', value);
    if (nextContactTab) {
      if (nextContactTab === 'available') next.delete('contact');
      else next.set('contact', nextContactTab);
      next.delete('outreachStatus');
    }
    next.delete('creator');
    next.delete('batch');
    setParams(next);
    setForm(null);
    setSelectedIds([]);
  }
  function changeContactTab(nextTab: 'available' | 'missing') {
    const next = new URLSearchParams(params);
    if (nextTab === 'available') next.delete('contact');
    else next.set('contact', 'missing');
    next.delete('outreachStatus');
    next.delete('creator');
    next.delete('batch');
    setParams(next);
    setForm(null);
    setSelectedIds([]);
    setBatchResult(null);
  }
  function changeOutreachStatus(nextStatus: '' | CreatorOutreachStatus) {
    const next = new URLSearchParams(params);
    next.delete('contact');
    if (nextStatus) next.set('outreachStatus', nextStatus);
    else next.delete('outreachStatus');
    setParams(next);
    setSelectedIds([]);
  }
  function changeProfileFilter(key: 'country' | 'creatorType', value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
    setSelectedIds([]);
    if (form === 'batch-send') setForm(null);
  }
  function resetFilters() {
    const next = new URLSearchParams(params);
    next.delete('q');
    next.delete('country');
    next.delete('creatorType');
    next.delete('outreachStatus');
    setParams(next);
    setSelectedIds([]);
    if (form === 'batch-send') setForm(null);
  }
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['outreach-creators', product] });
    void client.invalidateQueries({
      queryKey: ['outreach-ready-ids', product],
    });
    void client.invalidateQueries({
      queryKey: ['outreach-creator-summary', base],
    });
    void client.invalidateQueries({ queryKey: ['outreach-today', base] });
  };
  const enrichEmails = useMutation({
    mutationFn: (offset: number) =>
      post<CreatorEnrichEmailsResult>(`${base}/creators/enrich-emails`, {
        limit: 15,
        offset,
      }),
    onSuccess: () => refresh(),
  });
  const enrichProfiles = useMutation({
    mutationFn: () =>
      post<CreatorEnrichProfilesResult>(`${base}/creators/enrich-profiles`, {}),
    onSuccess: () => refresh(),
  });
  const bulkProfile = useMutation({
    mutationFn: (payload: {
      creatorIds: string[];
      country?: string | null;
      creatorType?: string | null;
    }) => post<{ updated: number }>(`${base}/creators/bulk-profile`, payload),
    onSuccess: () => {
      setBulkCountry('');
      setBulkCreatorType('');
      setForm(null);
      refresh();
    },
  });
  const rows = list.data?.pages.flat() ?? [];
  const unsentRowIds = rows
    .filter((row) => !row.unsubscribed && canStartOutreach(row.outreachState))
    .map((row) => row.id);
  const allReadyIds = readyIdsQuery.data?.ids ?? unsentRowIds;
  const readySet = new Set([...unsentRowIds, ...allReadyIds]);
  const selectedUnsentIds = selectedIds.filter((id) => readySet.has(id));
  const selectedAnyIds = selectedIds.filter(
    (id) => rows.some((row) => row.id === id) || readySet.has(id),
  );
  const allUnsentSelected =
    unsentRowIds.length > 0 &&
    unsentRowIds.every((id) => selectedUnsentIds.includes(id));
  const showBatchSelection =
    writable && contactTab === 'available' && !showingSent;
  const hasActiveFilters = Boolean(
    query || countryFilter || creatorTypeFilter || outreachStatus,
  );
  const activeFilterChips = [
    countryFilter
      ? `国家：${countryFilter === '__empty__' ? '未填国家' : formatCountryLabel(countryFilter)}`
      : null,
    creatorTypeFilter
      ? `类型：${creatorTypeFilter === '__empty__' ? '未分类' : creatorTypeFilter}`
      : null,
    query ? `关键词：${query}` : null,
  ].filter((item): item is string => Boolean(item));
  const countryOptions = [
    ...(summary.data?.countries ?? []),
    ...creatorCountryOptions
      .filter(
        (preset) =>
          !(summary.data?.countries ?? []).some(
            (existing) => existing.code === preset.code,
          ),
      )
      .map((preset) => ({ code: preset.code, count: 0 })),
  ];
  const creatorTypeOptions = [
    ...(summary.data?.creatorTypes ?? []),
    ...creatorTypePresets
      .filter(
        (preset) =>
          !(summary.data?.creatorTypes ?? []).some(
            (existing) => existing.type === preset,
          ),
      )
      .map((preset) => ({ type: preset, count: 0 })),
  ];

  return (
    <div className="min-w-0 space-y-3">
      <PageHeading
        title="创作者建联"
        description="管理产品下的创作者资源与建联记录。"
        action={
          <Button variant="outline" asChild>
            <Link to={product ? `/tasks?product=${product}` : '/tasks'}>
              建联任务
            </Link>
          </Button>
        }
      />
      {mailbox.data && (
        <MailboxStatus mailbox={mailbox.data} admin={admin} product={product} />
      )}
      {mailbox.error && (
        <ErrorState
          error={mailbox.error}
          retry={() => void mailbox.refetch()}
        />
      )}
      {!product ? (
        <EmptyState
          title="请选择产品"
          description="使用页面顶部的产品切换器查看对应创作者。"
        />
      ) : (
        <>
          <nav
            aria-label="建联视图"
            className="flex flex-wrap gap-1 rounded-lg border bg-card px-3"
          >
            {[
              { label: '今日工作台', value: 'today' },
              { label: '资源库', value: 'creators' },
              { label: '寻找任务', value: 'discovery' },
              { label: '统一回信', value: 'inbox' },
              { label: '发送容量', value: 'capacity' },
              { label: '决策收件箱', value: 'decisions' },
            ].map(({ label, value }) => {
              const current = view === value;
              return (
                <button
                  key={label}
                  type="button"
                  aria-current={current ? 'page' : undefined}
                  className={`-mb-px border-b-2 px-3 py-2 text-[13px] ${current ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                  onClick={current ? undefined : () => changeView(value)}
                >
                  {label}
                </button>
              );
            })}
          </nav>
          {view === 'today' && (
            <OutreachToday base={base} navigate={changeView} />
          )}
          {(view === 'inbox' || view === 'decisions') && (
            <OutreachInbox
              base={base}
              onCreator={(id) => showDetail('creator', id)}
              actorId={writable ? member.data?.id : undefined}
              admin={admin}
              decisions={view === 'decisions'}
            />
          )}
          {view === 'capacity' && <OutreachCapacity mailbox={mailbox.data} />}
          {view === 'discovery' && (
            <DiscoveryRules
              key={product}
              base={base}
              writable={writable}
              onCreator={(id) => showDetail('creator', id)}
            />
          )}
          {view === 'creators' && (
            <>
              <FilterBar className="mb-0">
                <div className="flex flex-wrap items-center gap-2 border-b pb-2">
                  <nav
                    aria-label="创作者邮箱分类"
                    className="mr-auto flex flex-wrap items-center gap-1"
                  >
                    <button
                      type="button"
                      aria-current={
                        contactTab === 'available' && !showingSent
                          ? 'page'
                          : undefined
                      }
                      className={`-mb-[9px] border-b-2 px-3 py-1.5 text-[13px] ${
                        contactTab === 'available' && !showingSent
                          ? 'border-primary font-semibold text-primary'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
                      }`}
                      onClick={() => changeContactTab('available')}
                    >
                      可发信（已有邮箱
                      {summary.data ? ` · ${summary.data.withEmail}` : ''}）
                    </button>
                    <button
                      type="button"
                      aria-current={showingSent ? 'page' : undefined}
                      className={`-mb-[9px] border-b-2 px-3 py-1.5 text-[13px] ${
                        showingSent
                          ? 'border-primary font-semibold text-primary'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
                      }`}
                      onClick={() => changeOutreachStatus('sent')}
                    >
                      已发送
                      {summary.data?.sent !== undefined
                        ? `（${summary.data.sent}）`
                        : ''}
                    </button>
                    <button
                      type="button"
                      aria-current={
                        contactTab === 'missing' ? 'page' : undefined
                      }
                      className={`-mb-[9px] border-b-2 px-3 py-1.5 text-[13px] ${
                        contactTab === 'missing'
                          ? 'border-primary font-semibold text-primary'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
                      }`}
                      onClick={() => changeContactTab('missing')}
                    >
                      待补邮箱
                      {summary.data ? `（${summary.data.missingEmail}）` : ''}
                    </button>
                  </nav>
                  {summary.data && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      今日新增有邮箱 {summary.data.todayWithEmail}
                      {summary.data.dailyEmailGoal > 0
                        ? ` / 目标 ${summary.data.dailyEmailGoal}`
                        : ''}
                    </span>
                  )}
                  {(supportsTemplates || writable) &&
                    contactTab === 'available' && (
                      <Button
                        variant={form === 'templates' ? 'secondary' : 'outline'}
                        aria-expanded={form === 'templates'}
                        onClick={() =>
                          setForm(form === 'templates' ? null : 'templates')
                        }
                      >
                        查看邮件模板
                      </Button>
                    )}
                  {writable ? (
                    <>
                      {summary.data &&
                        (summary.data.missingCountry > 0 ||
                          summary.data.missingType > 0) && (
                          <Button
                            variant="outline"
                            disabled={enrichProfiles.isPending}
                            onClick={() => enrichProfiles.mutate()}
                          >
                            {enrichProfiles.isPending
                              ? '正在补全国家/类型…'
                              : '补全国家/类型'}
                          </Button>
                        )}
                      {contactTab === 'missing' && (
                        <Button
                          variant="default"
                          disabled={enrichEmails.isPending}
                          onClick={() => enrichEmails.mutate(0)}
                        >
                          {enrichEmails.isPending
                            ? '正在补全邮箱…'
                            : '补全公开邮箱'}
                        </Button>
                      )}
                      <Button
                        variant={form === 'youtube' ? 'secondary' : 'outline'}
                        aria-expanded={form === 'youtube'}
                        onClick={() =>
                          setForm(form === 'youtube' ? null : 'youtube')
                        }
                      >
                        搜索 YouTube
                      </Button>
                      <Button
                        variant={
                          form === 'link'
                            ? 'secondary'
                            : contactTab === 'available'
                              ? 'default'
                              : 'outline'
                        }
                        aria-expanded={form === 'link'}
                        onClick={() => setForm(form === 'link' ? null : 'link')}
                      >
                        手动录入
                      </Button>
                      <Button
                        variant={form === 'csv' ? 'secondary' : 'outline'}
                        aria-expanded={form === 'csv'}
                        onClick={() => setForm(form === 'csv' ? null : 'csv')}
                      >
                        导入 CSV
                      </Button>
                      <Button asChild variant="outline">
                        <a
                          href={`/api${base}/creators-export`}
                          download="creators.csv"
                        >
                          导出 CSV
                        </a>
                      </Button>
                    </>
                  ) : (
                    <Badge variant="neutral">只读</Badge>
                  )}
                </div>
                <search className="mt-2">
                  <form
                    key={JSON.stringify([
                      query,
                      contactTab,
                      outreachStatus,
                      countryFilter,
                      creatorTypeFilter,
                    ])}
                    aria-label="筛选创作者"
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const fields = new FormData(event.currentTarget);
                      const next = new URLSearchParams(params);
                      const qVal = String(fields.get('q') ?? '').trim();
                      if (qVal) next.set('q', qVal);
                      else next.delete('q');
                      setParams(next);
                      setSelectedIds([]);
                    }}
                  >
                    <label className="min-w-44 grow space-y-1 text-xs">
                      <span>名称、邮箱、链接或发现关键词</span>
                      <Input
                        type="search"
                        name="q"
                        maxLength={160}
                        defaultValue={query}
                      />
                    </label>
                    <div className="space-y-1 text-xs">
                      <label htmlFor="country-filter">国家/地区</label>
                      <select
                        id="country-filter"
                        value={countryFilter}
                        onChange={(event) =>
                          changeProfileFilter('country', event.target.value)
                        }
                        className="block h-8 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="">全部国家</option>
                        {countryOptions.map((item) => (
                          <option key={item.code} value={item.code}>
                            {formatCountryLabel(item.code)}
                            {item.count > 0 ? ` (${item.count})` : ''}
                          </option>
                        ))}
                        <option value="__empty__">
                          未填国家
                          {summary.data
                            ? ` (${summary.data.missingCountry})`
                            : ''}
                        </option>
                      </select>
                    </div>
                    <div className="space-y-1 text-xs">
                      <label htmlFor="creator-type-filter">博主类型</label>
                      <select
                        id="creator-type-filter"
                        value={creatorTypeFilter}
                        onChange={(event) =>
                          changeProfileFilter('creatorType', event.target.value)
                        }
                        className="block h-8 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="">全部类型</option>
                        {creatorTypeOptions.map((item) => (
                          <option key={item.type} value={item.type}>
                            {item.type}
                            {item.count > 0 ? ` (${item.count})` : ''}
                          </option>
                        ))}
                        <option value="__empty__">
                          未分类
                          {summary.data ? ` (${summary.data.missingType})` : ''}
                        </option>
                      </select>
                    </div>
                    {contactTab === 'available' && (
                      <div className="space-y-1 text-xs">
                        <label htmlFor="outreach-status-filter">发信状态</label>
                        <select
                          id="outreach-status-filter"
                          value={outreachStatus}
                          onChange={(event) =>
                            changeOutreachStatus(
                              event.target.value as '' | CreatorOutreachStatus,
                            )
                          }
                          className="block h-8 rounded-md border border-input bg-card px-2 text-xs"
                        >
                          <option value="">
                            全部有邮箱
                            {summary.data ? ` (${summary.data.withEmail})` : ''}
                          </option>
                          <option value="unsent">
                            可发首封
                            {summary.data
                              ? ` (${summary.data.readyToSend})`
                              : ''}
                          </option>
                          <option value="contacted">
                            已排期或已处理
                            {summary.data ? ` (${summary.data.contacted})` : ''}
                          </option>
                          {Object.entries(outreachStateMeta)
                            .filter(([state]) => state !== 'unsent')
                            .map(([state, [label]]) => (
                              <option key={state} value={state}>
                                {label}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                    <Button type="submit" variant="outline">
                      筛选
                    </Button>
                    {hasActiveFilters && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={resetFilters}
                      >
                        重置筛选
                      </Button>
                    )}
                  </form>
                </search>
                {writable &&
                  contactTab === 'available' &&
                  !showingSent &&
                  (unsentRowIds.length > 0 ||
                    (readyIdsQuery.data?.total ?? 0) > 0) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2 text-xs">
                      {unsentRowIds.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setSelectedIds(
                              allUnsentSelected ? [] : unsentRowIds,
                            )
                          }
                        >
                          {allUnsentSelected
                            ? '取消全选'
                            : `全选本页待首封（${unsentRowIds.length}）`}
                        </Button>
                      )}
                      {readyIdsQuery.data && readyIdsQuery.data.total > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant={
                            selectedUnsentIds.length > 0 ? 'outline' : 'default'
                          }
                          onClick={() => {
                            setSelectedIds(readyIdsQuery.data.ids);
                            setForm('batch-send');
                          }}
                        >
                          {activeFilterChips.length > 0
                            ? `按当前筛选批量发信（${readyIdsQuery.data.ids.length}${
                                readyIdsQuery.data.total >
                                readyIdsQuery.data.ids.length
                                  ? ` / 共 ${readyIdsQuery.data.total}`
                                  : ''
                              } 位）`
                            : `全部待首封批量发信（${readyIdsQuery.data.ids.length} 位）`}
                        </Button>
                      )}
                      {selectedUnsentIds.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            setForm(form === 'batch-send' ? null : 'batch-send')
                          }
                        >
                          {form === 'batch-send'
                            ? '收起批量发信'
                            : `发送已选（${selectedUnsentIds.length} 位）`}
                        </Button>
                      )}
                      {selectedAnyIds.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant={
                            form === 'bulk-profile' ? 'secondary' : 'outline'
                          }
                          onClick={() =>
                            setForm(
                              form === 'bulk-profile' ? null : 'bulk-profile',
                            )
                          }
                        >
                          批量打标签（{selectedAnyIds.length}）
                        </Button>
                      )}
                      <span className="text-muted-foreground">
                        {activeFilterChips.length > 0
                          ? `当前筛选：${activeFilterChips.join(' · ')}`
                          : '筛选国家或博主类型后，可直接一键选中匹配博主批量排期发信。'}
                      </span>
                    </div>
                  )}
                {writable &&
                  form === 'bulk-profile' &&
                  selectedAnyIds.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-2.5 text-xs">
                      <div className="space-y-1">
                        <label htmlFor="bulk-country">批量设置国家/地区</label>
                        <select
                          id="bulk-country"
                          value={bulkCountry}
                          onChange={(event) =>
                            setBulkCountry(event.target.value)
                          }
                          className="block h-8 rounded-md border border-input bg-card px-2 text-xs"
                        >
                          <option value="">不修改</option>
                          <option value="__clear__">清空国家</option>
                          {creatorCountryOptions.map((item) => (
                            <option key={item.code} value={item.code}>
                              {item.label} ({item.code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="bulk-creator-type">
                          批量设置博主类型
                        </label>
                        <select
                          id="bulk-creator-type"
                          value={bulkCreatorType}
                          onChange={(event) =>
                            setBulkCreatorType(event.target.value)
                          }
                          className="block h-8 rounded-md border border-input bg-card px-2 text-xs"
                        >
                          <option value="">不修改</option>
                          <option value="__clear__">清空类型</option>
                          {creatorTypePresets.map((preset) => (
                            <option key={preset} value={preset}>
                              {preset}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          bulkProfile.isPending ||
                          (!bulkCountry && !bulkCreatorType)
                        }
                        onClick={() =>
                          bulkProfile.mutate({
                            creatorIds: selectedAnyIds,
                            ...(bulkCountry
                              ? {
                                  country:
                                    bulkCountry === '__clear__'
                                      ? null
                                      : bulkCountry,
                                }
                              : {}),
                            ...(bulkCreatorType
                              ? {
                                  creatorType:
                                    bulkCreatorType === '__clear__'
                                      ? null
                                      : bulkCreatorType,
                                }
                              : {}),
                          })
                        }
                      >
                        {bulkProfile.isPending
                          ? '保存中…'
                          : `应用到已选 ${selectedAnyIds.length} 位`}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setForm(null)}
                      >
                        取消
                      </Button>
                      {bulkProfile.error && (
                        <p
                          role="alert"
                          className="w-full text-xs text-status-danger-fg"
                        >
                          {bulkProfile.error.message}
                        </p>
                      )}
                    </div>
                  )}
                {enrichProfiles.error && (
                  <p
                    role="alert"
                    className="mt-2 text-xs text-status-danger-fg"
                  >
                    {enrichProfiles.error.message}
                  </p>
                )}
                {enrichProfiles.data && (
                  <div
                    role="status"
                    className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-status-info-bg px-2.5 py-1.5 text-xs text-status-info-fg"
                  >
                    <span>
                      {enrichProfiles.data.scanned === 0
                        ? '当前所有创作者均已补全或检查过国家与类型。'
                        : `本次检查 ${enrichProfiles.data.scanned} 位创作者：补全国家 ${enrichProfiles.data.updatedCountry} 位、自动识别博主类型 ${enrichProfiles.data.updatedType} 位。`}
                      {enrichProfiles.data.remaining > 0 &&
                        ` 还有 ${enrichProfiles.data.remaining} 位未检查。`}
                    </span>
                    {enrichProfiles.data.remaining > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 bg-card px-2 text-xs"
                        disabled={enrichProfiles.isPending}
                        onClick={() => enrichProfiles.mutate()}
                      >
                        继续下一批
                      </Button>
                    )}
                    <button
                      type="button"
                      className="ml-auto text-xs underline"
                      onClick={() => enrichProfiles.reset()}
                    >
                      关闭
                    </button>
                  </div>
                )}
                {batchResult && (
                  <div
                    role="status"
                    className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-status-info-bg px-2.5 py-1.5 text-xs text-status-info-fg"
                  >
                    <span>
                      批量排期完成：已成功加入发送队列 {batchResult.queued} 封
                      {batchResult.skipped.length > 0
                        ? `，跳过 ${batchResult.skipped.length} 位（${batchResult.skipped
                            .slice(0, 3)
                            .map((s) => `${s.name}：${s.reason}`)
                            .join('；')}）`
                        : '。'}
                    </span>
                    <button
                      type="button"
                      className="ml-auto underline"
                      onClick={() => setBatchResult(null)}
                    >
                      关闭
                    </button>
                  </div>
                )}
                {enrichEmails.error && (
                  <p
                    role="alert"
                    className="mt-2 text-xs text-status-danger-fg"
                  >
                    {enrichEmails.error.message}
                  </p>
                )}
                {enrichEmails.data && (
                  <div
                    role="status"
                    className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-status-info-bg px-2.5 py-1.5 text-xs text-status-info-fg"
                  >
                    <span>
                      {enrichEmails.data.scanned === 0
                        ? '当前没有待补全的 YouTube 创作者。'
                        : `本次扫描 ${enrichEmails.data.scanned} 位 YouTube 创作者，成功补全 ${enrichEmails.data.enriched} 个公开邮箱。`}
                      {enrichEmails.data.remaining > 0 &&
                        ` 还有 ${enrichEmails.data.remaining} 位未扫描。`}
                    </span>
                    {enrichEmails.data.remaining > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 bg-card px-2 text-xs"
                        disabled={enrichEmails.isPending}
                        onClick={() =>
                          enrichEmails.mutate(enrichEmails.data.nextOffset)
                        }
                      >
                        继续扫下一批
                      </Button>
                    )}
                    <button
                      type="button"
                      className="ml-auto text-xs underline"
                      onClick={() => enrichEmails.reset()}
                    >
                      关闭
                    </button>
                  </div>
                )}
              </FilterBar>
              {writable &&
                contactTab === 'available' &&
                form === 'batch-send' &&
                selectedUnsentIds.length > 0 && (
                  <BatchSendPanel
                    key={`${base}:${member.data!.id}`}
                    actorId={member.data!.id}
                    previewName={
                      rows.find((row) => row.id === selectedUnsentIds[0])?.name
                    }
                    base={base}
                    creatorIds={selectedUnsentIds}
                    supportsTemplates={supportsTemplates}
                    admin={admin}
                    mailbox={mailbox.data}
                    onClose={() => setForm(null)}
                    onDone={(result) => {
                      setBatchResult(result);
                      setSelectedIds([]);
                      setForm(null);
                      refresh();
                    }}
                  />
                )}
              {(supportsTemplates || writable) && form === 'templates' && (
                <TemplateLibrary
                  key={`${base}:${member.data?.id}`}
                  supportsTemplates={supportsTemplates}
                  actorId={writable ? member.data?.id : undefined}
                  base={base}
                  onClose={() => setForm(null)}
                />
              )}
              {writable && form === 'youtube' && (
                <YouTubeDiscovery key={product} base={base} onSaved={refresh} />
              )}
              {writable && form === 'link' && (
                <CreatorForm
                  base={base}
                  onSaved={(id) => {
                    refresh();
                    showDetail('creator', id);
                  }}
                />
              )}
              {writable && form === 'csv' && (
                <ImportForm
                  base={base}
                  onSaved={(id) => {
                    refresh();
                    showDetail('batch', id);
                  }}
                />
              )}
            </>
          )}
          {view !== 'capacity' && creatorId && (
            <CreatorDetail
              key={`${base}:${member.data?.id}:${creatorId}`}
              actorId={member.data?.id}
              base={base}
              id={creatorId}
              mailbox={mailbox.data}
              writable={writable}
              admin={admin}
              modal={view === 'inbox' || view === 'decisions'}
              onClose={() => showDetail('creator')}
              onDeleted={() => {
                showDetail('creator');
                void client.invalidateQueries({
                  queryKey: ['outreach-creators', product],
                });
                void client.invalidateQueries({
                  queryKey: ['outreach-detail', base, creatorId],
                });
              }}
              onBatch={(id) => showDetail('batch', id)}
            />
          )}
          {view === 'creators' && batchId && (
            <section
              className="min-w-0 rounded-lg border bg-card p-3"
              aria-label="导入批次"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="min-w-0 text-sm font-semibold break-all">
                  {batch.data?.filename ?? '导入批次'}
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => showDetail('batch')}
                >
                  关闭批次
                </Button>
              </div>
              {batch.isPending && <Loading />}
              {batch.error && <ErrorState error={batch.error} />}
              {batch.data && (
                <>
                  <p className="mb-2 text-xs text-muted-foreground">
                    {dateTime(batch.data.createdAt)}
                  </p>
                  <ImportRows
                    rows={batch.data.rows}
                    onCreator={(id) => showDetail('creator', id)}
                  />
                </>
              )}
            </section>
          )}
          {view === 'creators' && list.isPending && <Loading />}
          {view === 'creators' && list.error && (
            <ErrorState error={list.error} retry={() => void list.refetch()} />
          )}
          {view === 'creators' &&
            list.isSuccess &&
            (rows.length ? (
              <section
                className="min-w-0 rounded-lg border bg-card"
                aria-label="创作者列表"
              >
                <Table className="table-fixed">
                  <TableHeader>
                    <TableRow className="bg-muted/60">
                      {showBatchSelection && (
                        <TableHead className="w-8 px-2 sm:w-10 sm:px-3">
                          <input
                            type="checkbox"
                            aria-label="全选本页待首封创作者"
                            checked={allUnsentSelected}
                            disabled={unsentRowIds.length === 0}
                            onChange={(event) =>
                              setSelectedIds(
                                event.target.checked ? unsentRowIds : [],
                              )
                            }
                          />
                        </TableHead>
                      )}
                      <TableHead
                        className={showingSent ? 'w-[24%]' : 'w-[30%] sm:w-2/5'}
                      >
                        创作者
                      </TableHead>
                      {!showingSent && (
                        <TableHead className="hidden w-24 md:table-cell">
                          来源
                        </TableHead>
                      )}
                      <TableHead
                        className={
                          showingSent
                            ? 'hidden w-[22%] md:table-cell'
                            : undefined
                        }
                      >
                        {contactTab === 'available' ? '商务邮箱' : '邮箱状态'}
                      </TableHead>
                      {showingSent && <TableHead>已发送内容</TableHead>}
                      {contactTab === 'available' && (
                        <TableHead className="w-26 sm:w-28">建联进度</TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => {
                      const state: CreatorOutreachState =
                        row.outreachState ?? 'unsent';
                      const selectable =
                        showBatchSelection &&
                        canStartOutreach(row.outreachState) &&
                        !row.unsubscribed;
                      const checked = selectedUnsentIds.includes(row.id);
                      return (
                        <TableRow key={row.id}>
                          {showBatchSelection && (
                            <TableCell className="px-2 sm:px-3">
                              <input
                                type="checkbox"
                                aria-label={`选择 ${row.name || row.link}`}
                                disabled={!selectable}
                                checked={checked}
                                onChange={(event) =>
                                  setSelectedIds((prev) =>
                                    event.target.checked
                                      ? [...new Set([...prev, row.id])]
                                      : prev.filter((item) => item !== row.id),
                                  )
                                }
                              />
                            </TableCell>
                          )}
                          <TableCell className="whitespace-normal">
                            <Button
                              className="h-auto max-w-full justify-start px-0 text-left whitespace-normal break-all"
                              size="sm"
                              variant="link"
                              onClick={() => showDetail('creator', row.id)}
                            >
                              {row.name || row.link}
                            </Button>
                            {(row.country || row.creatorType) && (
                              <div className="mt-1 flex flex-wrap items-center gap-1">
                                {row.country && (
                                  <Badge
                                    variant="neutral"
                                    className="text-[11px]"
                                  >
                                    {formatCountryLabel(row.country)}
                                  </Badge>
                                )}
                                {row.creatorType && (
                                  <Badge variant="info" className="text-[11px]">
                                    {row.creatorType}
                                  </Badge>
                                )}
                              </div>
                            )}
                          </TableCell>
                          {!showingSent && (
                            <TableCell className="hidden md:table-cell">
                              {row.youtubeSource
                                ? 'YouTube'
                                : row.batchId
                                  ? 'CSV'
                                  : '手动录入'}
                            </TableCell>
                          )}
                          <TableCell
                            className={
                              showingSent
                                ? 'hidden whitespace-normal break-all md:table-cell'
                                : 'whitespace-normal break-all'
                            }
                          >
                            {(row.hasContact ?? Boolean(row.email)) ? (
                              <span className="text-xs text-foreground">
                                {row.email || '已登记'}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">
                                待补邮箱
                              </span>
                            )}
                          </TableCell>
                          {showingSent && (
                            <TableCell className="whitespace-normal [overflow-wrap:anywhere]">
                              {row.sentMail ? (
                                <MailPreview
                                  endpoint={`${base}/sent-mail/${row.sentMail.id}`}
                                  row={row.sentMail}
                                  sent
                                />
                              ) : (
                                <span className="text-muted-foreground">
                                  暂无邮件内容
                                </span>
                              )}
                            </TableCell>
                          )}
                          {contactTab === 'available' && (
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1">
                                {row.outreachState && (
                                  <Badge variant={outreachStateMeta[state][1]}>
                                    {outreachStateMeta[state][0]}
                                  </Badge>
                                )}
                                {row.unsubscribed && (
                                  <Badge variant="neutral">已退订</Badge>
                                )}
                              </div>
                              {row.outreachSentAt && (
                                <div className="mt-1 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                                  {dateTime(row.outreachSentAt)}
                                </div>
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <div className="flex items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
                  <span className="tabular-nums">已显示 {rows.length} 条</span>
                  {list.hasNextPage && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={list.isFetchingNextPage}
                      onClick={() => void list.fetchNextPage()}
                    >
                      加载更多
                    </Button>
                  )}
                </div>
              </section>
            ) : (
              <EmptyState
                title={
                  hasActiveFilters
                    ? '没有匹配的创作者'
                    : contactTab === 'available'
                      ? '暂无已有邮箱的创作者'
                      : '暂无待补邮箱的创作者'
                }
                description={
                  hasActiveFilters
                    ? '调整关键词、国家、博主类型或发信状态再试。'
                    : contactTab === 'available'
                      ? '可以在「待补邮箱」里点击补全，或在「寻找任务」中设置每日有邮箱寻人目标。'
                      : '所有创作者均已补全邮箱，或前往「寻找任务」发现更多创作者。'
                }
              />
            ))}
        </>
      )}
    </div>
  );
}

function CreatorForm({
  base,
  onSaved,
}: {
  base: string;
  onSaved: (id: string) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (input: ReturnType<typeof creatorInput.parse>) =>
      post<{ creator: Creator; duplicate: boolean }>(base + '/creators', input),
    onSuccess: ({ creator, duplicate }) => {
      if (duplicate) setErrors({ link: '产品内已有该链接' });
      else onSaved(creator.id);
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = creatorInput.safeParse(values);
    setErrors(
      parsed.success
        ? {}
        : Object.fromEntries(
            parsed.error.issues.map((issue) => [
              issue.path[0],
              issue.path[0] === 'email' ? '邮箱格式无效' : issue.message,
            ]),
          ),
    );
    if (parsed.success) save.mutate(parsed.data);
  }
  return (
    <form
      noValidate
      onSubmit={submit}
      className="grid min-w-0 gap-3 rounded-lg border bg-card p-3 sm:grid-cols-2"
    >
      {[
        { name: 'link', title: '创作者链接', required: true, type: 'url' },
        { name: 'name', title: '创作者名称', required: false, type: 'text' },
        {
          name: 'email',
          title: '联系邮箱（选填，填写后可直接发信）',
          required: false,
          type: 'email',
        },
      ].map(({ name, title, required, type }) => (
        <div
          key={name}
          className={name === 'link' ? 'sm:col-span-2' : undefined}
        >
          <label
            className="mb-1 block text-xs font-medium"
            htmlFor={`creator-${name}`}
          >
            {title}
          </label>
          <Input
            id={`creator-${name}`}
            name={name}
            required={required}
            type={type}
            aria-invalid={!!errors[name]}
            aria-describedby={errors[name] ? `error-${name}` : undefined}
            onChange={() => {
              if (errors[name])
                setErrors((current) => ({ ...current, [name]: '' }));
            }}
          />
          {errors[name] && (
            <p
              id={`error-${name}`}
              role="alert"
              className="mt-1 text-xs text-status-danger-fg"
            >
              {errors[name]}
            </p>
          )}
        </div>
      ))}
      <div>
        <label
          className="mb-1 block text-xs font-medium"
          htmlFor="creator-country"
        >
          国家/地区（选填）
        </label>
        <select
          id="creator-country"
          name="country"
          defaultValue=""
          className="h-8 w-full rounded-md border border-input bg-card px-2 text-sm"
        >
          <option value="">暂不指定</option>
          {creatorCountryOptions.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label} ({item.code})
            </option>
          ))}
        </select>
      </div>
      <div>
        <label
          className="mb-1 block text-xs font-medium"
          htmlFor="creator-type"
        >
          博主类型（选填）
        </label>
        <select
          id="creator-type"
          name="creatorType"
          defaultValue=""
          className="h-8 w-full rounded-md border border-input bg-card px-2 text-sm"
        >
          <option value="">自动识别 / 暂不指定</option>
          {creatorTypePresets.map((preset) => (
            <option key={preset} value={preset}>
              {preset}
            </option>
          ))}
        </select>
      </div>
      {save.error && (
        <p role="alert" className="text-xs text-status-danger-fg sm:col-span-2">
          {save.error.message}
        </p>
      )}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button disabled={save.isPending} type="submit">
          保存创作者
        </Button>
        {save.data?.duplicate && (
          <Button
            type="button"
            variant="outline"
            onClick={() => onSaved(save.data.creator.id)}
          >
            查看已有记录
          </Button>
        )}
      </div>
    </form>
  );
}

function ImportForm({
  base,
  onSaved,
}: {
  base: string;
  onSaved: (id: string) => void;
}) {
  const [file, setFile] = useState<File>();
  const preview = useMutation({
    mutationFn: async (selected: File) => {
      if (selected.size > 48000) throw new Error('CSV 最大支持 48 KB');
      const csv = new TextDecoder('utf-8', { fatal: true }).decode(
        await selected.arrayBuffer(),
      );
      const input = { filename: selected.name, csv };
      const result = await post<{ rows: CsvRow[] }>(
        base + '/batches/preview',
        input,
      );
      return { ...result, input };
    },
  });
  const confirm = useMutation({
    mutationFn: (input: { filename: string; csv: string }) =>
      post<CsvBatch>(base + '/batches', input),
    onSuccess: (batch) => onSaved(batch.id),
  });
  const error = preview.error ?? confirm.error;
  const busy = preview.isPending || confirm.isPending;
  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
      aria-label="导入创作者"
    >
      <div className="flex flex-wrap items-center gap-2">
        <a
          className="text-[13px] text-primary underline"
          download="creators.csv"
          href="data:text/csv;charset=utf-8,link%2Cname%2Cemail%2Ccountry%2Ccreator_type%0D%0A"
        >
          下载 CSV 模板
        </a>
        <span className="text-xs text-muted-foreground" id="csv-limit">
          UTF-8，最多 500 条，48 KB
        </span>
      </div>
      <label htmlFor="creator-csv" className="block text-xs font-medium">
        选择 CSV 文件
      </label>
      <Input
        id="creator-csv"
        type="file"
        accept=".csv,text/csv"
        aria-describedby="csv-limit"
        disabled={busy}
        onChange={(event) => {
          setFile(event.currentTarget.files?.[0]);
          preview.reset();
          confirm.reset();
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!file || busy}
          variant="outline"
          onClick={() => file && preview.mutate(file)}
        >
          预览校验
        </Button>
        {preview.data && (
          <Button
            disabled={busy}
            onClick={() => confirm.mutate(preview.data.input)}
          >
            确认导入
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {error.message}
        </p>
      )}
      {preview.data && <ImportRows rows={preview.data.rows} />}
    </section>
  );
}

const csvStatus = {
  valid: ['可导入', 'info'],
  created: ['已新增', 'success'],
  duplicate: ['重复', 'warning'],
  failed: ['失败', 'danger'],
} as const;

function ImportRows({
  rows,
  onCreator,
}: {
  rows: CsvRow[];
  onCreator?: (id: string) => void;
}) {
  const count = (status: CsvRow['status']) =>
    rows.filter((row) => row.status === status).length;
  return (
    <>
      <p
        className="mb-2 text-xs text-muted-foreground tabular-nums"
        role="status"
      >
        {onCreator ? `新增 ${count('created')}` : `可导入 ${count('valid')}`} ·
        重复 {count('duplicate')} · 失败 {count('failed')}
      </p>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow className="bg-muted/60">
            <TableHead className="w-12">行号</TableHead>
            <TableHead className="w-20">状态</TableHead>
            <TableHead>链接与原因</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.line}>
              <TableCell className="tabular-nums">{row.line}</TableCell>
              <TableCell>
                <Badge variant={csvStatus[row.status][1]}>
                  {csvStatus[row.status][0]}
                </Badge>
              </TableCell>
              <TableCell className="whitespace-normal break-all">
                {row.creatorId && onCreator ? (
                  <button
                    type="button"
                    className="text-left break-all text-primary underline"
                    onClick={() => onCreator(row.creatorId!)}
                  >
                    {row.link}
                  </button>
                ) : (
                  row.link
                )}
                {row.reason && (
                  <div className="text-xs text-muted-foreground">
                    {row.reason}
                  </div>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
