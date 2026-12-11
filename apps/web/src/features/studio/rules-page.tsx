import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { Activity, Eye, Plus, Save } from 'lucide-react';
import { toast } from 'sonner';
import {
  canWrite,
  defaultStudioRuleValues,
  formatZodError,
  studioCategoryLabels,
  studioEventInput,
  studioObservationInput,
  studioRuleDraftInput,
  type StudioCategory,
  type StudioEventItem,
  type StudioRuleDraftInput,
  type StudioRulePreview,
  type StudioRuleVersion,
} from '@guangmo/contracts';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';
import { useProducts } from '@/features/products/product-context';
import { FeedSources } from '@/features/settings/feed-sources';
import { TrendsCollection } from './trends-collection';
import { EventObservations } from './event-observations';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeading,
} from '@/components/page-state';

export default function StudioRulesPage() {
  const { product, active } = useProducts();
  const targetProduct = product || active[0]?.id || '';
  const [params, setParams] = useSearchParams();
  const requestedView = params.get('view');
  const client = useQueryClient();
  const member = useQuery(memberQuery);
  const writable =
    canWrite(member.data?.role ?? 'viewer') &&
    active.some((item) => item.id === targetProduct);
  const canManageSources = writable && member.data?.role === 'admin';
  const view =
    requestedView === 'rules' ||
    requestedView === 'events' ||
    (requestedView === 'sources' && canManageSources)
      ? requestedView
      : 'collection';

  const ruleQuery = useQuery({
    queryKey: ['studio-rule-current', targetProduct],
    queryFn: () =>
      api<{
        current: StudioRuleVersion | null;
        defaults: StudioRuleDraftInput | null;
      }>(
        '/studio/rules/current?' +
          new URLSearchParams({ product: targetProduct }),
      ),
    enabled: Boolean(targetProduct),
  });

  const versionsQuery = useQuery({
    queryKey: ['studio-rule-versions', targetProduct],
    queryFn: () =>
      api<StudioRuleVersion[]>(
        '/studio/rules/versions?' +
          new URLSearchParams({ product: targetProduct }),
      ),
    enabled: Boolean(targetProduct),
  });

  const eventsQuery = useQuery({
    queryKey: ['studio-events', targetProduct],
    queryFn: () =>
      api<StudioEventItem[]>(
        '/studio/events?' + new URLSearchParams({ product: targetProduct }),
      ),
    enabled: Boolean(targetProduct),
  });

  const [draftOverride, setDraftOverride] = useState<{
    key: string;
    value: StudioRuleDraftInput;
  } | null>(null);
  const [preview, setPreview] = useState<StudioRulePreview | null>(null);
  const [creatingEvent, setCreatingEvent] = useState(false);
  const [inspectingEvent, setInspectingEvent] =
    useState<StudioEventItem | null>(null);
  const [observingEvent, setObservingEvent] = useState<StudioEventItem | null>(
    null,
  );
  const [updatingFact, setUpdatingFact] = useState<StudioEventItem | null>(
    null,
  );

  const serverDraftKey = `${targetProduct}:${ruleQuery.data?.current?.id ?? 'default'}`;
  const baseDraft: StudioRuleDraftInput = ruleQuery.data?.current
    ? {
        product: ruleQuery.data.current.product,
        weights: ruleQuery.data.current.weights,
        categories: ruleQuery.data.current.categories,
        timezone: ruleQuery.data.current.timezone,
        dailyHour: ruleQuery.data.current.dailyHour,
        dailyMinute: ruleQuery.data.current.dailyMinute,
        dailyTopN: ruleQuery.data.current.dailyTopN,
        burstEnabled: ruleQuery.data.current.burstEnabled,
        burstIntervalHours: ruleQuery.data.current.burstIntervalHours,
        burstMaxPerWindow: ruleQuery.data.current.burstMaxPerWindow,
        burstMinDelta: ruleQuery.data.current.burstMinDelta,
        burstBaselineFloor: ruleQuery.data.current.burstBaselineFloor,
        autoIngestToLibrary: ruleQuery.data.current.autoIngestToLibrary,
        dailyBudgetCents: ruleQuery.data.current.dailyBudgetCents,
        minTemplateSamples: ruleQuery.data.current.minTemplateSamples,
      }
    : (ruleQuery.data?.defaults ??
      defaultStudioRuleValues(targetProduct || 'default'));

  const draft =
    draftOverride?.key === serverDraftKey ? draftOverride.value : baseDraft;

  function patchDraft(patch: Partial<StudioRuleDraftInput>) {
    setDraftOverride({
      key: serverDraftKey,
      value: { ...draft, ...patch, product: targetProduct },
    });
    // Any draft mutation invalidates previous preview per PRD §7.
    setPreview(null);
  }

  const runPreview = useMutation({
    mutationFn: () => post<StudioRulePreview>('/studio/rules/preview', draft),
    onSuccess: (data) => {
      setPreview(data);
      toast.success('预览已生成，核对后可确认下批生效');
    },
    onError: (err) => toast.error(err.message),
  });

  const confirmSave = useMutation({
    mutationFn: () =>
      post<StudioRuleVersion>('/studio/rules/versions', {
        ...draft,
        previewId: preview?.previewId,
      }),
    onSuccess: (saved) => {
      setPreview(null);
      setDraftOverride(null);
      void client.invalidateQueries({ queryKey: ['studio-rule-current'] });
      void client.invalidateQueries({ queryKey: ['studio-rule-versions'] });
      void client.invalidateQueries({ queryKey: ['studio-summary'] });
      toast.success(`热度规则 v${saved.version} 已保存，将在下一批生产生效`);
    },
    onError: (err) => toast.error(err.message),
  });

  const createEvent = useMutation({
    mutationFn: (payload: unknown) => post('/studio/events', payload),
    onSuccess: () => {
      setCreatingEvent(false);
      setPreview(null);
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      toast.success('热点事件已录入');
    },
    onError: (err) => toast.error(err.message),
  });

  const addObservation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: unknown }) =>
      post(`/studio/events/${id}/observations`, payload),
    onSuccess: () => {
      setObservingEvent(null);
      setPreview(null);
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      toast.success('观测数据已记录');
      void client.invalidateQueries({
        queryKey: ['studio-event-observations'],
      });
    },
    onError: (err) => toast.error(err.message),
  });

  const updateFact = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: unknown }) =>
      api<{ frozenVideos: number }>(`/studio/events/${id}/fact`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setUpdatingFact(null);
      setPreview(null);
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      void client.invalidateQueries({ queryKey: ['studio-videos'] });
      toast.success(
        res.frozenVideos > 0
          ? `事实已升级版本，已自动冻结 ${res.frozenVideos} 条旧版本成片待复核`
          : '事实版本已更新',
      );
    },
    onError: (err) => toast.error(err.message),
  });

  if (!targetProduct) {
    return (
      <EmptyState
        title="请先在顶部选择具体产品"
        description="热度规则与热点事件按产品独立配置和生效。"
      />
    );
  }

  function switchView(nextView: 'collection' | 'events' | 'rules' | 'sources') {
    const next = new URLSearchParams(params);
    next.set('product', targetProduct);
    if (nextView === 'collection') next.delete('view');
    else next.set('view', nextView);
    setParams(next);
  }

  return (
    <>
      <PageHeading
        title="热点工作台"
        description="浏览每日趋势机会、核验三维结论与来源，并管理热点事件与采集词。"
        action={
          view === 'events' &&
          writable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCreatingEvent(true)}
            >
              <Plus className="size-3.5" />
              录入热点事件
            </Button>
          )
        }
      />
      <nav
        aria-label="热点工作台视图"
        className="mb-3 flex flex-wrap gap-1 rounded-lg border bg-card px-3"
      >
        {(
          [
            ['collection', '机会推荐'],
            [
              'events',
              eventsQuery.data?.length
                ? `热点事件 (${eventsQuery.data.length})`
                : '热点事件',
            ],
            ['rules', '热度规则'],
            ['sources', '数据源管理'],
          ] as const
        )
          .filter(([id]) => id !== 'sources' || canManageSources)
          .map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={view === id ? 'page' : undefined}
              className={`-mb-px border-b-2 px-3 py-2 text-[13px] ${view === id ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
              onClick={() => switchView(id)}
            >
              {label}
            </button>
          ))}
      </nav>

      {(view === 'collection' || view === 'sources') && (
        <div className="space-y-3">
          <TrendsCollection
            key={targetProduct + ':' + view}
            product={targetProduct}
            writable={writable}
            manage={view === 'sources'}
            onOpenSources={
              canManageSources ? () => switchView('sources') : undefined
            }
          />
          {view === 'sources' && <FeedSources productScope={targetProduct} />}
        </div>
      )}

      {view === 'rules' &&
        (ruleQuery.isPending ? (
          <Loading />
        ) : ruleQuery.error ? (
          <ErrorState
            error={ruleQuery.error}
            retry={() => void ruleQuery.refetch()}
          />
        ) : (
          <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
            <section className="space-y-4 rounded-lg border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">规则草案配置</h2>
                  <Badge variant="info">
                    {ruleQuery.data.current
                      ? `当前生效 v${ruleQuery.data.current.version}`
                      : '尚未保存首版'}
                  </Badge>
                </div>
                <span className="text-xs text-muted-foreground">
                  历史视频不受新规则影响
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['search', '美国搜索关注权重 (0-100)'],
                    ['media', '独立媒体报道权重 (0-100)'],
                    ['social', '社交新增互动权重 (0-100)'],
                    ['spread', '跨来源扩散权重 (0-100)'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className="space-y-1">
                    <Label htmlFor={`w-${key}`}>{label}</Label>
                    <Input
                      id={`w-${key}`}
                      type="number"
                      min={0}
                      max={100}
                      disabled={!writable}
                      value={draft.weights[key]}
                      onChange={(e) =>
                        patchDraft({
                          weights: {
                            ...draft.weights,
                            [key]: Math.max(
                              0,
                              Math.min(100, Number(e.target.value || 0)),
                            ),
                          },
                        })
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <Label>
                  题材范围 <span className="text-destructive">*</span>（至少选择
                  1 项，不允许空保存）
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    Object.entries(studioCategoryLabels) as [
                      StudioCategory,
                      string,
                    ][]
                  ).map(([cat, label]) => {
                    const activeCat = draft.categories.includes(cat);
                    return (
                      <Button
                        key={cat}
                        type="button"
                        size="sm"
                        disabled={!writable}
                        variant={activeCat ? 'secondary' : 'outline'}
                        onClick={() =>
                          patchDraft({
                            categories: activeCat
                              ? draft.categories.filter((c) => c !== cat)
                              : [...draft.categories, cat],
                          })
                        }
                      >
                        {label}
                      </Button>
                    );
                  })}
                </div>
                {draft.categories.length === 0 && (
                  <p role="alert" className="text-xs text-destructive">
                    请至少选择一个题材范围；为避免静默停产或扩大范围，系统禁止保存空题材规则。
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="rule-tz">调度时区（支持夏令时）</Label>
                  <Input
                    id="rule-tz"
                    disabled={!writable}
                    value={draft.timezone}
                    onChange={(e) => patchDraft({ timezone: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rule-time">每日执行时间</Label>
                  <Input
                    id="rule-time"
                    type="time"
                    disabled={!writable}
                    value={`${String(draft.dailyHour).padStart(2, '0')}:${String(draft.dailyMinute).padStart(2, '0')}`}
                    onChange={(e) => {
                      const [h, m] = e.target.value.split(':').map(Number);
                      patchDraft({
                        dailyHour: Number.isFinite(h) ? h : 9,
                        dailyMinute: Number.isFinite(m) ? m : 0,
                      });
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rule-topn">
                    每日综合 TopN（每事件 2 条）
                  </Label>
                  <Input
                    id="rule-topn"
                    type="number"
                    min={1}
                    max={10}
                    disabled={!writable}
                    value={draft.dailyTopN}
                    onChange={(e) =>
                      patchDraft({ dailyTopN: Number(e.target.value || 5) })
                    }
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="rule-budget">
                    单日预算上限（美元，0=不限）
                  </Label>
                  <Input
                    id="rule-budget"
                    type="number"
                    min={0}
                    step="0.5"
                    disabled={!writable}
                    value={draft.dailyBudgetCents / 100}
                    onChange={(e) =>
                      patchDraft({
                        dailyBudgetCents: Math.round(
                          Number(e.target.value || 0) * 100,
                        ),
                      })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rule-delta">飙升最小新增量</Label>
                  <Input
                    id="rule-delta"
                    type="number"
                    min={0}
                    disabled={!writable}
                    value={draft.burstMinDelta}
                    onChange={(e) =>
                      patchDraft({ burstMinDelta: Number(e.target.value || 0) })
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rule-samples">优先复用最低自有样本</Label>
                  <Input
                    id="rule-samples"
                    type="number"
                    min={1}
                    disabled={!writable}
                    value={draft.minTemplateSamples}
                    onChange={(e) =>
                      patchDraft({
                        minTemplateSamples: Number(e.target.value || 5),
                      })
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!writable}
                    checked={draft.burstEnabled}
                    onChange={(e) =>
                      patchDraft({ burstEnabled: e.target.checked })
                    }
                  />
                  启用每 {draft.burstIntervalHours} 小时飙升热点追加（每窗口最多{' '}
                  {draft.burstMaxPerWindow} 条）
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!writable}
                    checked={draft.autoIngestToLibrary}
                    onChange={(e) =>
                      patchDraft({ autoIngestToLibrary: e.target.checked })
                    }
                  />
                  生成与质检完成后自动进入视频库
                </label>
              </div>

              {writable && (
                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  <Button
                    variant="outline"
                    disabled={runPreview.isPending}
                    onClick={() => {
                      const parsed = studioRuleDraftInput.safeParse(draft);
                      if (!parsed.success) {
                        toast.error(formatZodError(parsed.error).message);
                        return;
                      }
                      runPreview.mutate();
                    }}
                  >
                    <Eye className="size-3.5" />
                    {runPreview.isPending ? '预览计算中…' : '预览新规则影响'}
                  </Button>
                  <Button
                    disabled={!preview || confirmSave.isPending}
                    onClick={() => confirmSave.mutate()}
                  >
                    <Save className="size-3.5" />
                    {confirmSave.isPending ? '保存中…' : '确认下批生效'}
                  </Button>
                  {!preview && (
                    <span className="text-xs text-muted-foreground">
                      修改草案后须先点击预览，不能沿用过期预览确认。
                    </span>
                  )}
                </div>
              )}
            </section>

            <section className="space-y-4 rounded-lg border bg-card p-5">
              <h2 className="text-sm font-semibold">规则预览与版本历史</h2>
              {preview ? (
                <div className="space-y-3 text-xs">
                  <div className="rounded-md border border-primary/20 bg-primary-soft/35 p-3">
                    <p className="font-medium text-foreground">
                      草案预计每日产出：{preview.estimatedDailyVideos} 条（Top
                      {draft.dailyTopN} × 2 角度，不以不合格事件凑数）
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      {preview.coverageNote}
                    </p>
                    <p className="mt-1 tabular-nums text-muted-foreground">
                      预览有效期至：{dateTime(preview.expiresAt)}
                    </p>
                  </div>
                  {preview.draftRanking.length > 0 ? (
                    <ul className="space-y-2">
                      {preview.draftRanking.map((row, idx) => (
                        <li
                          key={row.eventId}
                          className="rounded-md border p-2.5 tabular-nums"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              #{idx + 1} {row.title}
                            </span>
                            <Badge
                              variant={row.eligible ? 'success' : 'warning'}
                            >
                              {row.eligible
                                ? `得分 ${row.compositeScore}`
                                : row.skipReason}
                            </Badge>
                          </div>
                          <p className="mt-1 text-muted-foreground">
                            {studioCategoryLabels[row.category]} ·{' '}
                            {row.coverageLabel} · 来源 {row.sourceCount}
                            {row.burstScore !== null
                              ? ` · 飙升分 ${row.burstScore}`
                              : ''}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground">
                      当前所选题材下暂无候选事件。
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  点击左侧“预览新规则影响”，系统将按真实热点事件与观测数据对比现行规则与草案的排名及预计产出。
                </p>
              )}

              {versionsQuery.data && versionsQuery.data.length > 0 && (
                <div className="space-y-2 border-t pt-3 text-xs">
                  <h3 className="font-semibold text-foreground">
                    规则版本记录（{versionsQuery.data.length}）
                  </h3>
                  <ul className="space-y-1.5 text-muted-foreground tabular-nums">
                    {versionsQuery.data.slice(0, 6).map((ver) => (
                      <li
                        key={ver.id}
                        className="flex flex-wrap justify-between gap-2 rounded bg-muted/30 px-2.5 py-1.5"
                      >
                        <span>
                          v{ver.version} · 权重 {ver.weights.search}/
                          {ver.weights.media}/{ver.weights.social}/
                          {ver.weights.spread} · Top{ver.dailyTopN}
                        </span>
                        <span>{dateTime(ver.effectiveAt)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        ))}

      {view === 'events' && (
        <section className="space-y-3 rounded-lg border bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">热点事件与观测</h2>
              <p className="text-xs text-muted-foreground">
                打开事件查看观测趋势和原始证据。视频生产使用已核验事件。
              </p>
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link
                to={`/studio/rules?${new URLSearchParams({ product: targetProduct, view: canManageSources ? 'sources' : 'collection' })}`}
              >
                {canManageSources ? '查看采集状态' : '查看机会推荐'}
              </Link>
            </Button>
          </div>
          {eventsQuery.isPending ? (
            <Loading />
          ) : eventsQuery.error ? (
            <ErrorState
              error={eventsQuery.error}
              retry={() => void eventsQuery.refetch()}
            />
          ) : !eventsQuery.data?.length ? (
            <EmptyState
              title="暂无热点事件"
              description="录入带来源的事件后，就可以在这里查看观测和证据。"
            />
          ) : (
            <div className="space-y-2.5">
              {eventsQuery.data.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={ev.verified ? 'success' : 'warning'}>
                        {ev.verified ? '已核验' : '待核验'}
                      </Badge>
                      <Badge variant="neutral">
                        {studioCategoryLabels[ev.category]}
                      </Badge>
                      <Badge variant="info">事实 v{ev.factVersion}</Badge>
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto whitespace-normal px-0 text-left"
                        onClick={() => setInspectingEvent(ev)}
                      >
                        {ev.title}
                      </Button>
                    </div>
                    <p className="text-muted-foreground">{ev.summary}</p>
                    <p className="tabular-nums text-muted-foreground">
                      地区 {ev.region} · 来源 {ev.sources.length} 条 · 观测{' '}
                      {ev.observationCount} 次 · 更新 {dateTime(ev.updatedAt)}
                    </p>
                  </div>
                  {writable && (
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setObservingEvent(ev)}
                      >
                        <Activity className="size-3.5" />
                        记录观测
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setUpdatingFact(ev)}
                      >
                        更新事实
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <Dialog
        open={inspectingEvent?.product === targetProduct}
        onOpenChange={(open) => {
          if (!open) setInspectingEvent(null);
        }}
      >
        {inspectingEvent?.product === targetProduct && (
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{inspectingEvent.title}</DialogTitle>
              <DialogDescription>
                {inspectingEvent.region} ·{' '}
                {studioCategoryLabels[inspectingEvent.category]} ·{' '}
                {inspectingEvent.verified ? '已核验' : '待核验'}
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
              {inspectingEvent.summary}
            </p>
            <EventObservations
              key={inspectingEvent.id}
              event={inspectingEvent}
            />
            <section className="space-y-1" aria-label="事件来源">
              <h3 className="text-sm font-semibold">原始来源</h3>
              {inspectingEvent.sources.length ? (
                <ul className="space-y-1 text-sm">
                  {inspectingEvent.sources.map((source, index) => (
                    <li
                      key={`${source.url}:${index}`}
                      className="[overflow-wrap:anywhere]"
                    >
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary underline"
                      >
                        {source.url}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">暂无来源。</p>
              )}
            </section>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={creatingEvent} onOpenChange={setCreatingEvent}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>录入热点事件</DialogTitle>
            <DialogDescription>
              标记“已核验”前必须提供至少 1 条有效 HTTP(S) 来源。
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const f = new FormData(event.currentTarget);
              const url = String(f.get('sourceUrl') ?? '').trim();
              const parsed = studioEventInput.safeParse({
                product: targetProduct,
                title: String(f.get('title') ?? ''),
                region: String(f.get('region') ?? 'US'),
                category: String(f.get('category') ?? 'ai_tools'),
                summary: String(f.get('summary') ?? ''),
                verified: f.get('verified') === 'on',
                sources: url
                  ? [
                      {
                        url,
                        title: String(f.get('sourceTitle') ?? ''),
                        publisher: String(f.get('publisher') ?? ''),
                        excerpt: String(f.get('excerpt') ?? ''),
                        publishedAt: null,
                      },
                    ]
                  : [],
              });
              if (!parsed.success) {
                toast.error(formatZodError(parsed.error).message);
                return;
              }
              createEvent.mutate(parsed.data);
            }}
          >
            <Input name="title" placeholder="事件标题 *" required />
            <div className="grid grid-cols-2 gap-2">
              <select
                name="category"
                defaultValue="ai_tools"
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                {Object.entries(studioCategoryLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                name="region"
                defaultValue="US"
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                <option value="US">美国</option>
                <option value="UK">英国</option>
                <option value="EU">欧洲</option>
                <option value="Global">全球</option>
              </select>
            </div>
            <Textarea
              name="summary"
              rows={3}
              placeholder="已核验核心事实摘要 *"
            />
            <Input
              name="sourceUrl"
              type="url"
              placeholder="来源链接 https://"
            />
            <div className="grid grid-cols-2 gap-2">
              <Input name="publisher" placeholder="发布方/媒体名" />
              <Input name="sourceTitle" placeholder="来源标题" />
            </div>
            <Textarea name="excerpt" rows={2} placeholder="原文核验摘录" />
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" name="verified" />
              已人工核验事实与来源（允许参与自动排榜与出片）
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreatingEvent(false)}
              >
                取消
              </Button>
              <Button disabled={createEvent.isPending}>保存事件</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(observingEvent)}
        onOpenChange={(open) => {
          if (!open) setObservingEvent(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>记录热度观测：{observingEvent?.title}</DialogTitle>
            <DialogDescription>
              至少两次同口径观测可计算飙升速度；缺指标留空保持未知。
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const f = new FormData(event.currentTarget);
              const valRaw = String(f.get('value') ?? '').trim();
              const parsed = studioObservationInput.safeParse({
                source: String(f.get('source') ?? ''),
                metric: String(f.get('metric') ?? 'social'),
                value: valRaw === '' ? null : Number(valRaw),
                windowKey:
                  String(f.get('windowKey') ?? '').trim() ||
                  new Date().toISOString().slice(0, 13),
              });
              if (!parsed.success) {
                toast.error(formatZodError(parsed.error).message);
                return;
              }
              addObservation.mutate({
                id: observingEvent!.id,
                payload: parsed.data,
              });
            }}
          >
            <Input
              name="source"
              placeholder="观测来源（如 Google Trends / X / TikTok）*"
            />
            <select
              name="metric"
              defaultValue="social"
              className="h-8 w-full rounded-md border bg-background px-2 text-xs"
            >
              <option value="search">美国搜索关注 (search)</option>
              <option value="media">独立媒体报道 (media)</option>
              <option value="social">社交新增互动 (social)</option>
              <option value="spread">跨来源扩散 (spread)</option>
            </select>
            <Input
              name="value"
              type="number"
              min={0}
              step="any"
              placeholder="观测数值（缺失留空）"
            />
            <Input
              name="windowKey"
              defaultValue={new Date().toISOString().slice(0, 13)}
              placeholder="统计窗口标识"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setObservingEvent(null)}
              >
                取消
              </Button>
              <Button disabled={addObservation.isPending}>保存观测</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(updatingFact)}
        onOpenChange={(open) => {
          if (!open) setUpdatingFact(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>更新事实版本：{updatingFact?.title}</DialogTitle>
            <DialogDescription>
              保存后事实版本升至 v{(updatingFact?.factVersion ?? 1) + 1}
              ；勾选核心事实变更将自动冻结历史旧片待复核，同时保留在途费用预占直至结算。
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const f = new FormData(event.currentTarget);
              updateFact.mutate({
                id: updatingFact!.id,
                payload: {
                  summary: String(f.get('summary') ?? ''),
                  reason: String(f.get('reason') ?? ''),
                  coreFactChanged: f.get('coreFactChanged') === 'on',
                },
              });
            }}
          >
            <Textarea
              name="summary"
              rows={4}
              defaultValue={updatingFact?.summary ?? ''}
              placeholder="更新后的最新事实摘要 *"
            />
            <Input
              name="reason"
              placeholder="事实更新说明（如官方更正时间/数据）*"
            />
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" name="coreFactChanged" defaultChecked />
              涉及核心事实变化（自动冻结基于旧版事实的成片待复核）
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setUpdatingFact(null)}
              >
                取消
              </Button>
              <Button disabled={updateFact.isPending}>确认更新事实</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
