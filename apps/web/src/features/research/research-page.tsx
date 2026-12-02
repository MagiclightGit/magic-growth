import { ResearchDetailFrame } from './components/research-detail-frame';
import {
  ProductField,
  ProductName,
  useProducts,
} from '@/features/products/product-context';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Clock3,
  ArrowLeft,
  LoaderCircle,
  Search,
  Sparkles,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { RunDetails } from './run-details';
import { toast } from 'sonner';
import {
  canWrite,
  creativeTypeLabels,
  isProductContextIncomplete,
  productResearchPlaceholder,
  summarizeResearchRun,
  type ResearchRun,
} from '@guangmo/contracts';
import { integrationQuery, memberQuery, researchQuery } from '@/lib/queries';
import { post, dateTime } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card, CardHeader, CardContent, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

import {
  EmptyState,
  Loading,
  ErrorState,
  PageHeading,
} from '@/components/page-state';

function initialGoalFromQuery() {
  const sp = new URLSearchParams(window.location.search);
  const template = sp.get('template');
  if (template !== 'dramas' && template !== 'creatives') return '';
  const creativeType = sp.get('creativeType') as
    keyof typeof creativeTypeLabels | null;
  const typeLabel =
    creativeType && creativeType in creativeTypeLabels
      ? creativeTypeLabels[creativeType]
      : '热门视频与创意内容';
  return `研究最近一周目标市场的${typeLabel}趋势。逐条记录内容标题、平台、市场、题材、开场钩子、节奏与叙事结构参考，附原始来源及发布时间。热度必须给出可核验的榜单或播放数据、观测时间、统计口径及原链接；无法取得标记未知，区分事实、估算和分析判断，不凭主观印象称为飙升。提出原创迁移方向，避免复制具体情节、台词或素材。`;
}

export default function ResearchPage() {
  const { product, products } = useProducts();
  const [productOverride, setProductOverride] = useState<{
    scope: string;
    value: string;
  } | null>(null);
  const researchProduct =
    productOverride?.scope === product ? productOverride.value : product;
  const setResearchProduct = (value: string) =>
    setProductOverride({ scope: product, value });
  const [goal, setGoal] = useState(initialGoalFromQuery);
  const [params, setParams] = useSearchParams();
  const selected = params.get('run');
  const setSelected = (id: string | null) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('researchView');
      if (id) next.set('run', id);
      else next.delete('run');
      return next;
    });
  const client = useQueryClient();
  const integrations = useQuery(integrationQuery);
  const member = useQuery(memberQuery);
  const runs = useQuery(researchQuery);
  const writable = canWrite(member.data?.role ?? 'viewer');
  const configured =
    integrations.data?.agentConfigured && integrations.data.queueAvailable;
  const currentProductObj = products.find(
    (item) => item.id === researchProduct,
  );
  const exampleQuestions = currentProductObj?.exampleQuestions ?? [];
  const contextIncomplete = isProductContextIncomplete(currentProductObj);
  const create = useMutation({
    mutationFn: () =>
      post<ResearchRun>('/research', { goal, product: researchProduct }),
    onSuccess: (run) => {
      setGoal('');
      setSelected(run.id);
      void client.invalidateQueries({ queryKey: ['research'] });
      void client.invalidateQueries({ queryKey: ['overview'] });
      toast.success('研究已创建');
    },
    onError: (error) => toast.error(error.message),
  });
  if (selected)
    return (
      <ResearchDetailFrame>
        <Button
          variant="ghost"
          className="-ml-2 h-7 w-fit shrink-0 text-xs"
          onClick={() => setSelected(null)}
        >
          <ArrowLeft className="size-4" />
          返回研究记录
        </Button>
        <RunDetails key={selected} id={selected} />
      </ResearchDetailFrame>
    );
  return (
    <>
      <PageHeading
        title="Agent 研究"
        description="输入问题，获取有来源的研究报告；列表实时反映核对完整性与情报整理状态。"
        action={
          <Button variant="outline" asChild>
            <Link to="/schedules">
              <Clock3 className="size-4" />
              定时研究
            </Link>
          </Button>
        }
      />
      {(params.get('template') === 'dramas' ||
        params.get('template') === 'creatives') && (
        <p className="mb-5 text-sm text-muted-foreground">
          报告完成后核实来源，在{' '}
          <Link className="underline" to={`/dramas?product=${product ?? ''}`}>
            视频与创意参考
          </Link>{' '}
          整理结构与观测；需要每天研究，可在定时研究中使用本页目标。
        </p>
      )}
      <div className="grid gap-6">
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="size-4" />
              开始一次研究
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              <div className="mb-4 space-y-2">
                <ProductField
                  key={researchProduct || 'empty'}
                  defaultValue={researchProduct}
                  onChange={setResearchProduct}
                />
                {contextIncomplete && currentProductObj && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-warning-fg/20 bg-status-warning-bg/50 px-3 py-2 text-xs text-status-warning-fg">
                    <span>
                      「{currentProductObj.name}
                      」尚未完善产品简介与研究背景（研究对象/目标用户/主要市场），建议补充以提升研究准确度。
                    </span>
                    <Link
                      to="/products"
                      className="shrink-0 font-medium underline underline-offset-4"
                    >
                      去产品目录补充配置
                    </Link>
                  </div>
                )}
              </div>
              <Label htmlFor="goal" className="mb-2 block">
                研究目标
              </Label>
              <Textarea
                id="goal"
                className="min-h-36 resize-y leading-7"
                placeholder={productResearchPlaceholder(currentProductObj)}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                minLength={10}
                maxLength={2000}
                required
              />
              {exampleQuestions.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">
                    该产品示例问题：
                  </span>
                  {exampleQuestions.map((question, index) => (
                    <Button
                      key={index}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 max-w-full truncate text-xs font-normal"
                      onClick={() => setGoal(question)}
                    >
                      {question}
                    </Button>
                  ))}
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  可离开页面，稍后查看结果。
                </p>
                <Button
                  disabled={
                    !configured ||
                    !writable ||
                    !researchProduct ||
                    create.isPending
                  }
                >
                  {create.isPending ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Search className="size-4" />
                  )}
                  开始研究
                </Button>
              </div>
            </form>
            {integrations.error ? (
              <p className="mt-5 text-sm text-destructive">
                无法获取接入状态，请刷新重试。
              </p>
            ) : (
              integrations.data &&
              !configured && (
                <div className="mt-5 rounded-lg border bg-muted/40 p-4">
                  <p className="text-sm font-medium">研究服务尚未就绪</p>
                  <p className="mt-2 text-xs leading-6 text-muted-foreground">
                    {!integrations.data.agentConfigured
                      ? '模型与搜索服务尚未配置。'
                      : '研究执行暂时不可用。'}
                  </p>
                  <Button
                    size="sm"
                    variant="link"
                    className="mt-1 px-0"
                    asChild
                  >
                    <Link to="/settings">
                      查看接入状态
                      <ArrowUpRight className="size-3" />
                    </Link>
                  </Button>
                </div>
              )
            )}
          </CardContent>
        </Card>
      </div>
      <div className="mt-8 mb-4 flex items-center justify-between">
        <h2 className="text-base font-semibold">研究记录</h2>
      </div>
      {runs.isPending ? (
        <Loading />
      ) : runs.error ? (
        <ErrorState error={runs.error} />
      ) : runs.data.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {runs.data.map((run) => {
            const presentation = summarizeResearchRun(run);
            return (
              <button
                key={run.id}
                className="flex flex-col justify-between rounded-xl border bg-card p-5 text-left transition-colors hover:bg-accent/40"
                onClick={() => setSelected(run.id)}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <Badge variant={presentation.variant}>
                      {presentation.label}
                    </Badge>
                    <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                  </div>
                  <p className="mt-3 line-clamp-3 text-sm font-medium leading-6">
                    {run.goal}
                  </p>
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">
                    {presentation.detail}
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                  <span>
                    {run.product ? (
                      <ProductName id={run.product} />
                    ) : (
                      '待归属产品'
                    )}
                  </span>
                  <span>{dateTime(run.createdAt)}</span>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title="还没有研究记录"
          description="输入问题，开始第一次研究。"
        />
      )}
    </>
  );
}
