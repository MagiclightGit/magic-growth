import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  briefCollectionStatusMeta,
  briefSections,
  deriveBriefCollectionStatus,
  type DailyBrief,
} from '@guangmo/contracts';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeading,
} from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ProductName, useProducts } from '@/features/products/product-context';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const shanghai = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const health = {
  succeeded: { label: '成功', variant: 'success' as const },
  failed: { label: '失败', variant: 'danger' as const },
  pending: { label: '待完成', variant: 'info' as const },
  unobserved: { label: '窗口内无运行', variant: 'warning' as const },
};

export default function BriefsPage() {
  const { product } = useProducts();
  const [params, setParams] = useSearchParams();
  const filter = product ? '?' + new URLSearchParams({ product }) : '';
  const query = useQuery({
    queryKey: ['briefs', product],
    queryFn: () => api<DailyBrief[]>('/briefs' + filter),
    refetchInterval: 60000,
  });
  const edition =
    query.data?.find((brief) => brief.id === params.get('edition')) ??
    query.data?.[0];

  const status = edition ? deriveBriefCollectionStatus(edition) : null;
  const statusMeta = status ? briefCollectionStatusMeta[status] : null;
  const enabledCount =
    edition?.enabledSourceCount ?? edition?.coverage.length ?? 0;
  const totalCount = edition?.totalSourceCount ?? enabledCount;
  const succeededCount =
    edition?.coverage.filter((source) => source.state === 'succeeded').length ??
    0;
  const settingsHref = edition
    ? `/settings?${new URLSearchParams({ product: edition.product })}`
    : `/settings${filter}`;
  const uncollected =
    status === 'unconfigured' ||
    status === 'not_executed' ||
    status === 'failed';

  return (
    <>
      <PageHeading
        title="每日情报简报"
        description="北京时间每天 09:05 生成站内简报，明确区分未配置、未执行、失败与正常监测结果。"
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to={settingsHref}>配置采集来源</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to={'/intelligence' + filter}>返回收件箱</Link>
            </Button>
          </div>
        }
      />
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !edition || !status || !statusMeta ? (
        <EmptyState
          title="暂无简报"
          description="第一期生成后会显示在这里；请先在采集设置中配置启用来源。"
          action={
            <Button size="sm" asChild>
              <Link to={'/settings' + filter}>去配置采集来源</Link>
            </Button>
          }
        />
      ) : (
        <div className="max-w-4xl space-y-4">
          <label className="flex flex-wrap items-center gap-3 text-sm">
            选择期次
            <select
              className="h-8 max-w-full rounded-md border bg-card px-3 text-[13px]"
              value={edition.id}
              onChange={(event) =>
                setParams((current) => {
                  const next = new URLSearchParams(current);
                  next.set('edition', event.target.value);
                  return next;
                })
              }
            >
              {query.data.map((brief) => {
                const briefStatus =
                  briefCollectionStatusMeta[deriveBriefCollectionStatus(brief)];
                return (
                  <option key={brief.id} value={brief.id}>
                    {brief.businessDate} · {brief.product} · {briefStatus.label}
                  </option>
                );
              })}
            </select>
          </label>

          <section
            role="status"
            aria-label="本期采集状态"
            className={cn(
              'flex flex-wrap items-start justify-between gap-3 rounded-lg border px-4 py-3',
              status === 'failed'
                ? 'border-status-danger-fg/25 bg-status-danger-bg/60'
                : status === 'unconfigured' || status === 'not_executed'
                  ? 'border-status-warning-fg/25 bg-status-warning-bg/60'
                  : status === 'succeeded_with_items'
                    ? 'border-status-success-fg/25 bg-status-success-bg/50'
                    : 'border-border bg-card',
            )}
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                <p className="text-sm font-semibold text-foreground">
                  {statusMeta.headline}
                </p>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                {statusMeta.detail}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(status === 'unconfigured' ||
                status === 'failed' ||
                status === 'not_executed') && (
                <Button size="sm" asChild>
                  <Link to={settingsHref}>
                    {status === 'unconfigured'
                      ? '立即配置启用来源'
                      : '查看来源执行状态'}
                  </Link>
                </Button>
              )}
              {status === 'succeeded_empty' && (
                <Button size="sm" variant="outline" asChild>
                  <Link
                    to={`/candidates?${new URLSearchParams({ product: edition.product })}`}
                  >
                    查看待审核候选
                  </Link>
                </Button>
              )}
            </div>
          </section>

          <article className="space-y-5 rounded-xl border bg-card p-5 sm:p-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">
                  <ProductName id={edition.product} /> · {edition.businessDate}
                </h2>
                <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
              </div>
              <dl className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-2">
                <div className="tabular-nums">
                  <dt className="text-muted-foreground">简报生成时间</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {shanghai.format(new Date(edition.createdAt))}（北京时间）
                  </dd>
                </div>
                <div className="tabular-nums">
                  <dt className="text-muted-foreground">
                    数据统计窗口 / 截止时间
                  </dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {shanghai.format(new Date(edition.windowStart))} 至{' '}
                    {shanghai.format(new Date(edition.windowEnd))}（北京时间）
                  </dd>
                </div>
                <div className="tabular-nums">
                  <dt className="text-muted-foreground">实际覆盖范围</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {enabledCount === 0
                      ? totalCount > 0
                        ? `未配置启用来源（已登记 ${totalCount} 个但全部暂停）`
                        : '未配置任何启用订阅源'
                      : `已启用 ${enabledCount} 个订阅源 · 本期 ${succeededCount}/${enabledCount} 成功`}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">社媒与补充覆盖说明</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {edition.socialCoverageNote ??
                      '社媒渠道暂未自动接入，仅覆盖已人工导入并核验的数据。'}
                  </dd>
                </div>
              </dl>
            </div>

            {Object.entries(briefSections).map(([key, label]) => {
              const entries = edition.entries.filter(
                (entry) => entry.section === key,
              );
              return (
                <section className="space-y-2 border-t pt-3" key={key}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{label}</h3>
                    {key === 'social' && entries.length === 0 && (
                      <Badge variant="neutral">社媒未自动接入</Badge>
                    )}
                  </div>
                  {entries.length ? (
                    <ul className="space-y-3">
                      {entries.map((entry) => (
                        <li key={entry.id} className="space-y-1 text-sm">
                          <Link
                            className="font-medium underline underline-offset-4"
                            to={
                              '/intelligence?' +
                              new URLSearchParams({
                                product: edition.product,
                                view: 'history',
                                item: entry.id,
                              })
                            }
                          >
                            {entry.title}
                          </Link>
                          <p className="text-[13px] text-muted-foreground">
                            {entry.summary}
                          </p>
                          <a
                            href={entry.sourceUrl}
                            className="text-xs text-muted-foreground underline"
                            target="_blank"
                            rel="noreferrer"
                          >
                            原始来源
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {key === 'social'
                        ? '社媒渠道暂未自动接入，本期无已导入并核验的社媒条目。'
                        : uncollected
                          ? status === 'unconfigured'
                            ? '本期未配置启用来源，未执行采集（不代表无新增动态）。'
                            : status === 'failed'
                              ? '本期订阅源执行失败，未能获取新增动态。'
                              : '本期窗口内暂无采集执行记录。'
                          : '本期监测正常，该栏目暂无通过核验的新增信息。'}
                    </p>
                  )}
                </section>
              );
            })}

            {!!edition.leads.length && (
              <section className="space-y-2 border-t pt-3">
                <h3 className="text-sm font-semibold">补充线索</h3>
                {edition.leads.map((entry) => (
                  <p key={entry.id} className="text-sm">
                    <Link
                      to={
                        '/intelligence?' +
                        new URLSearchParams({
                          product: edition.product,
                          view: 'history',
                          item: entry.id,
                        })
                      }
                      className="underline"
                    >
                      {entry.title}
                    </Link>{' '}
                    · 原始时间未知
                  </p>
                ))}
              </section>
            )}

            {edition.entries.some((entry) => entry.action) && (
              <section className="space-y-2 border-t pt-3">
                <h3 className="text-sm font-semibold">今天建议做</h3>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {edition.entries
                    .filter((entry) => entry.action)
                    .slice(0, 3)
                    .map((entry) => (
                      <li key={entry.id}>{entry.action}</li>
                    ))}
                </ul>
              </section>
            )}

            <section className="space-y-2 border-t pt-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">订阅源覆盖明细</h3>
                <Link
                  to={settingsHref}
                  className="text-primary underline underline-offset-4"
                >
                  管理采集来源
                </Link>
              </div>
              {edition.coverage.length ? (
                <ul className="space-y-1.5">
                  {edition.coverage.map((source, index) => (
                    <li
                      key={index}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2"
                    >
                      <span className="font-medium text-foreground">
                        {source.name}
                      </span>
                      <div className="flex items-center gap-2">
                        <Badge variant={health[source.state].variant}>
                          {health[source.state].label}
                        </Badge>
                        {source.completedAt && (
                          <span className="tabular-nums text-muted-foreground">
                            {shanghai.format(new Date(source.completedAt))}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  {totalCount > 0
                    ? `当前产品已登记 ${totalCount} 个来源，但均处于暂停状态，未参与本期采集。`
                    : '当前产品尚未配置启用的订阅源，因此本期未执行自动采集。'}
                </p>
              )}
            </section>
          </article>
        </div>
      )}
    </>
  );
}
