import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Layers, Play, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  canWrite,
  formatZodError,
  studioAngleLabels,
  studioIdeaInput,
  studioIdeaSourceTypeLabels,
  type StudioAngle,
  type StudioEventItem,
  type StudioIdea,
  type StudioIdeaSourceType,
  type StudioTemplate,
} from '@guangmo/contracts';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';
import {
  ProductField,
  ProductName,
  useProducts,
} from '@/features/products/product-context';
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
import { cn } from '@/lib/utils';

const DramasPage = lazy(() => import('@/features/dramas/dramas-page'));

export default function StudioIdeasPage() {
  const { product } = useProducts();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'references' ? 'references' : 'ideas';
  const savedOnly = params.get('saved') === '1';
  const [creating, setCreating] = useState(false);
  const [producing, setProducing] = useState<StudioIdea | null>(null);
  const [angle, setAngle] = useState<StudioAngle>('flash');
  const [eventId, setEventId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [produceNotes, setProduceNotes] = useState('');

  const client = useQueryClient();
  const member = useQuery(memberQuery);
  const writable = canWrite(member.data?.role ?? 'viewer');

  const ideas = useQuery({
    queryKey: ['studio-ideas', product, savedOnly],
    queryFn: () =>
      api<StudioIdea[]>(
        '/studio/ideas?' +
          new URLSearchParams({
            ...(product ? { product } : {}),
            ...(savedOnly ? { saved: '1' } : {}),
          }),
      ),
    enabled: tab === 'ideas',
  });

  const events = useQuery({
    queryKey: ['studio-events', producing?.product],
    queryFn: () =>
      api<StudioEventItem[]>(
        '/studio/events?' +
          new URLSearchParams({ product: producing!.product }),
      ),
    enabled: Boolean(producing),
  });

  const templates = useQuery({
    queryKey: ['studio-templates', producing?.product],
    queryFn: () =>
      api<StudioTemplate[]>(
        '/studio/templates?' +
          new URLSearchParams({ product: producing!.product }),
      ),
    enabled: Boolean(producing),
  });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['studio-ideas'] });
    void client.invalidateQueries({ queryKey: ['studio-templates'] });
    void client.invalidateQueries({ queryKey: ['studio-jobs'] });
    void client.invalidateQueries({ queryKey: ['studio-summary'] });
  };

  const create = useMutation({
    mutationFn: (payload: unknown) =>
      post<StudioIdea>('/studio/ideas', payload),
    onSuccess: () => {
      setCreating(false);
      refresh();
      toast.success('灵感已保存');
    },
    onError: (err) => toast.error(err.message),
  });

  const toggleSave = useMutation({
    mutationFn: (idea: StudioIdea) =>
      api(`/studio/ideas/${idea.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ saved: !idea.saved }),
      }),
    onSuccess: () => refresh(),
    onError: (err) => toast.error(err.message),
  });

  const produce = useMutation({
    mutationFn: () =>
      post(`/studio/ideas/${producing!.id}/produce`, {
        angle,
        eventId: eventId || null,
        templateId: templateId || null,
        notes: produceNotes,
      }),
    onSuccess: () => {
      setProducing(null);
      setEventId('');
      setTemplateId('');
      setProduceNotes('');
      refresh();
      toast.success('已创建异步生产意图（后台须先完成事实核验）');
    },
    onError: (err) => toast.error(err.message),
  });

  const promote = useMutation({
    mutationFn: (idea: StudioIdea) =>
      post(`/studio/ideas/${idea.id}/promote-template`, {}),
    onSuccess: () => {
      refresh();
      toast.success('已沉淀为候选模板，请前往“套路与模板”补充结构并测试');
    },
    onError: (err) => toast.error(err.message),
  });

  const setTab = (nextTab: 'ideas' | 'references') => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (nextTab === 'references') next.set('tab', 'references');
        else next.delete('tab');
        return next;
      },
      { replace: true },
    );
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 pt-1">
        <nav aria-label="灵感库分区" className="flex flex-wrap gap-1">
          {[
            { value: 'ideas' as const, label: '社媒灵感' },
            { value: 'references' as const, label: '视频与创意参考' },
          ].map((item) => (
            <button
              key={item.value}
              type="button"
              aria-current={tab === item.value ? 'page' : undefined}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors',
                tab === item.value
                  ? 'border-primary font-medium text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
              onClick={() => setTab(item.value)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        {tab === 'ideas' && (
          <div className="flex items-center gap-1 pb-1">
            <Button
              size="sm"
              variant={!savedOnly ? 'secondary' : 'ghost'}
              onClick={() =>
                setParams((p) => {
                  const n = new URLSearchParams(p);
                  n.delete('saved');
                  return n;
                })
              }
            >
              全部
            </Button>
            <Button
              size="sm"
              variant={savedOnly ? 'secondary' : 'ghost'}
              onClick={() =>
                setParams((p) => {
                  const n = new URLSearchParams(p);
                  n.set('saved', '1');
                  return n;
                })
              }
            >
              已收藏
            </Button>
          </div>
        )}
      </div>

      {tab === 'references' ? (
        <Suspense fallback={<Loading />}>
          <DramasPage />
        </Suspense>
      ) : (
        <>
          <PageHeading
            title="灵感库"
            description="沉淀热点机会、外部高表现视频与自创想法；借鉴表达结构但不把参考内容直接当新闻事实。"
            action={
              writable && (
                <Button onClick={() => setCreating(true)}>
                  <Plus className="size-4" />
                  添加灵感
                </Button>
              )
            }
          />

          {ideas.isPending ? (
            <Loading />
          ) : ideas.error ? (
            <ErrorState
              error={ideas.error}
              retry={() => void ideas.refetch()}
            />
          ) : !ideas.data.length ? (
            <EmptyState
              title={savedOnly ? '暂无已收藏灵感' : '还没有灵感记录'}
              description="添加热点机会、外部高表现参考视频或自己的选题想法，支持一键交给系统生产或沉淀为候选模板。"
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {ideas.data.map((idea) => (
                <article
                  key={idea.id}
                  className="flex flex-col justify-between space-y-3 rounded-lg border bg-card p-4"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="info">
                          {studioIdeaSourceTypeLabels[idea.sourceType]}
                        </Badge>
                        {idea.platform && (
                          <Badge variant="neutral">{idea.platform}</Badge>
                        )}
                        <span className="text-xs text-muted-foreground">
                          <ProductName id={idea.product} />
                        </span>
                      </div>
                      {writable && (
                        <Button
                          size="sm"
                          variant={idea.saved ? 'secondary' : 'ghost'}
                          onClick={() => toggleSave.mutate(idea)}
                        >
                          <Bookmark className="size-3.5" />
                          {idea.saved ? '已收藏' : '收藏'}
                        </Button>
                      )}
                    </div>
                    <h2 className="text-sm font-semibold text-foreground">
                      {idea.title}
                    </h2>
                    {idea.notes && (
                      <p className="whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
                        {idea.notes}
                      </p>
                    )}
                    {(idea.hook || idea.structure) && (
                      <div className="space-y-1 rounded-md bg-muted/40 p-2.5 text-xs">
                        {idea.hook && (
                          <p>
                            <span className="font-medium text-foreground">
                              可学钩子：
                            </span>
                            {idea.hook}
                          </p>
                        )}
                        {idea.structure && (
                          <p>
                            <span className="font-medium text-foreground">
                              表达结构：
                            </span>
                            {idea.structure}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
                      <span>播放：{idea.views ?? '未知'}</span>
                      <span>增速：{idea.growthRate || '未知'}</span>
                      <span>
                        采样：
                        {idea.capturedAt ? dateTime(idea.capturedAt) : '未知'}
                      </span>
                      {idea.referenceUrl && (
                        <a
                          href={idea.referenceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary underline"
                        >
                          参考链接
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {dateTime(idea.createdAt)}
                    </span>
                    {writable && (
                      <div className="flex flex-wrap gap-2">
                        {idea.promotedTemplateId ? (
                          <Button size="sm" variant="ghost" asChild>
                            <Link
                              to={
                                product
                                  ? `/studio/templates?product=${product}`
                                  : '/studio/templates'
                              }
                            >
                              查看已沉淀模板
                            </Link>
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={promote.isPending}
                            onClick={() => promote.mutate(idea)}
                          >
                            <Layers className="size-3.5" />
                            沉淀为模板
                          </Button>
                        )}
                        <Button size="sm" onClick={() => setProducing(idea)}>
                          <Play className="size-3.5" />
                          交给系统做
                        </Button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>添加灵感</DialogTitle>
            <DialogDescription>
              填写灵感名称及参考链接或想法说明；缺失播放/增速数据请留空保持“未知”。
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-3.5"
            onSubmit={(event) => {
              event.preventDefault();
              const f = new FormData(event.currentTarget);
              const viewsRaw = String(f.get('views') ?? '').trim();
              const capturedRaw = String(f.get('capturedAt') ?? '').trim();
              const parsed = studioIdeaInput.safeParse({
                product: String(f.get('product') ?? ''),
                title: String(f.get('title') ?? ''),
                sourceType: String(
                  f.get('sourceType') ?? 'own_idea',
                ) as StudioIdeaSourceType,
                platform: String(f.get('platform') ?? ''),
                referenceUrl:
                  String(f.get('referenceUrl') ?? '').trim() || null,
                notes: String(f.get('notes') ?? ''),
                hook: String(f.get('hook') ?? ''),
                structure: String(f.get('structure') ?? ''),
                views: viewsRaw === '' ? null : Number(viewsRaw),
                growthRate: String(f.get('growthRate') ?? '').trim() || null,
                capturedAt: capturedRaw
                  ? new Date(capturedRaw).toISOString()
                  : null,
                saved: f.get('saved') === 'on',
              });
              if (!parsed.success) {
                toast.error(formatZodError(parsed.error).message);
                return;
              }
              create.mutate(parsed.data);
            }}
          >
            <ProductField defaultValue={product} />
            <div className="space-y-1.5">
              <Label htmlFor="idea-title">
                灵感名称 <span className="text-destructive">*</span>
              </Label>
              <Input id="idea-title" name="title" required maxLength={200} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="idea-source-type">灵感来源类型</Label>
                <select
                  id="idea-source-type"
                  name="sourceType"
                  defaultValue="external_video"
                  className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                >
                  {Object.entries(studioIdeaSourceTypeLabels).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="idea-platform">参考平台</Label>
                <Input
                  id="idea-platform"
                  name="platform"
                  placeholder="TikTok / YouTube Shorts / Reels"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="idea-url">参考链接（可选）</Label>
              <Input
                id="idea-url"
                name="referenceUrl"
                type="url"
                placeholder="https://"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="idea-notes">想法说明</Label>
              <Textarea
                id="idea-notes"
                name="notes"
                rows={3}
                placeholder="为什么值得借鉴？注意外部参考只借鉴表达结构，新闻事实需独立核验。"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="idea-hook">值得学习的钩子</Label>
                <Input id="idea-hook" name="hook" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="idea-structure">节奏 / 结构</Label>
                <Input id="idea-structure" name="structure" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="idea-views">采样播放量（未知留空）</Label>
                <Input id="idea-views" name="views" type="number" min={0} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="idea-growth">增速描述（未知留空）</Label>
                <Input
                  id="idea-growth"
                  name="growthRate"
                  placeholder="例如：24h +180%"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="idea-captured">采样时间（可选）</Label>
              <Input
                id="idea-captured"
                name="capturedAt"
                type="datetime-local"
              />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" name="saved" />
              立即加入收藏
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreating(false)}
              >
                取消
              </Button>
              <Button disabled={create.isPending}>
                {create.isPending ? '保存中…' : '保存灵感'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(producing)}
        onOpenChange={(open) => {
          if (!open) setProducing(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>交给系统做：{producing?.title}</DialogTitle>
            <DialogDescription>
              创建异步生产意图；后台必须先完成事件事实与来源核验，绝不把外部参考内容直接当新闻事实。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>表达角度</Label>
              <select
                className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                value={angle}
                onChange={(e) => setAngle(e.target.value as StudioAngle)}
              >
                {Object.entries(studioAngleLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>关联已核验热点事件（强烈建议选择）</Label>
              <select
                className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                value={eventId}
                onChange={(e) => setEventId(e.target.value)}
              >
                <option value="">
                  暂不关联（后台核验门禁会拦截直至补齐事实）
                </option>
                {(events.data ?? []).map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.verified ? '【已核验】' : '【待核验】'} {ev.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>参考套路模板（可选）</Label>
              <select
                className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
              >
                <option value="">按系统自动匹配</option>
                {(templates.data ?? []).map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} (v{tpl.currentVersion.version})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>补充说明</Label>
              <Textarea
                rows={3}
                value={produceNotes}
                onChange={(e) => setProduceNotes(e.target.value)}
                placeholder="补充选题侧重点或账号语境"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setProducing(null)}>
                取消
              </Button>
              <Button
                disabled={produce.isPending}
                onClick={() => produce.mutate()}
              >
                {produce.isPending ? '提交中…' : '创建异步生产任务'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
