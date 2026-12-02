import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  canWrite,
  extractionErrorCategoryLabels,
  type CandidateBatch,
  type RunStatus,
} from '@guangmo/contracts';
import { toast } from 'sonner';
import { api, dateTime, post } from '@/lib/api';
import { integrationQuery, memberQuery } from '@/lib/queries';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/page-state';

export function CandidateWorkflow({
  runId,
  product,
  researchStatus,
}: {
  runId: string;
  product?: string | null;
  researchStatus: RunStatus;
}) {
  const client = useQueryClient();
  const member = useQuery(memberQuery);
  const integration = useQuery(integrationQuery);
  const query = useQuery({
    queryKey: ['candidate-batch', runId, researchStatus],
    queryFn: () => api<CandidateBatch>(`/research/${runId}/candidates`),
    refetchInterval: (q) =>
      researchStatus === 'running' ||
      researchStatus === 'queued' ||
      ['queued', 'running'].includes(q.state.data?.extraction?.status ?? '')
        ? 3000
        : false,
  });
  const create = useMutation({
    mutationFn: () => post(`/research/${runId}/extraction`, {}),
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: ['candidate-batch', runId, researchStatus],
      });
      void client.invalidateQueries({ queryKey: ['research', runId] });
      void client.invalidateQueries({ queryKey: ['research'] });
      void client.invalidateQueries({ queryKey: ['overview'] });
      toast.success('已仅重新排队情报整理阶段');
    },
    onError: (error) => toast.error(error.message),
  });
  if (query.error)
    return (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  if (researchStatus !== 'succeeded' || !query.data) return null;
  const { extraction, candidates } = query.data;
  const writable = canWrite(member.data?.role ?? 'viewer');
  const manualComposeHref = product
    ? `/intelligence?${new URLSearchParams({ product, compose: '1' })}`
    : '/intelligence?compose=1';

  const badge = !extraction
    ? { label: '待整理', variant: 'info' as const }
    : extraction.status === 'queued'
      ? { label: '排队整理中', variant: 'info' as const }
      : extraction.status === 'running'
        ? { label: '正在整理', variant: 'info' as const }
        : extraction.status === 'failed'
          ? {
              label: extraction.errorCategory
                ? `整理失败 · ${extractionErrorCategoryLabels[extraction.errorCategory]}`
                : '整理失败',
              variant: 'danger' as const,
            }
          : extraction.outcome === 'empty_no_body'
            ? { label: '未取得有效正文', variant: 'warning' as const }
            : candidates.length > 0
              ? { label: '整理完成', variant: 'success' as const }
              : { label: '无可提炼情报', variant: 'neutral' as const };

  const headline = !extraction
    ? '可整理为候选情报'
    : extraction.status === 'queued'
      ? '等待后台开始整理情报'
      : extraction.status === 'running'
        ? `正在整理情报（第 ${Math.max(1, extraction.attempts)} 次尝试）`
        : extraction.status === 'failed'
          ? '情报整理失败'
          : extraction.outcome === 'empty_no_body'
            ? '无可提炼情报，需补充来源'
            : candidates.length
              ? `${candidates.length} 条候选情报 · ${candidates.filter((v) => v.status === 'pending').length} 条待审核`
              : '报告无可提炼的新事实（0 条候选）';

  return (
    <section
      className="space-y-3 rounded-lg border bg-card p-4"
      aria-label="情报整理"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={badge.variant}>{badge.label}</Badge>
            <p role="status" className="text-sm font-medium text-foreground">
              {headline}
            </p>
          </div>
          {extraction?.outcome === 'empty_no_body' && (
            <p className="text-xs leading-5 text-muted-foreground">
              本次研究未取得可核验的网页正文，系统判定为合法零条结果且不自动重试，请补充公开可访问来源或手工补录线索。
            </p>
          )}
          {extraction?.status === 'succeeded' &&
            extraction.outcome !== 'empty_no_body' &&
            candidates.length === 0 && (
              <p className="text-xs leading-5 text-muted-foreground">
                模型已检查报告与来源，未发现符合入库标准的新增事实，不视为技术失败。
              </p>
            )}
          {extraction?.status === 'failed' && (
            <div className="space-y-1.5 rounded-md border border-status-danger-fg/20 bg-status-danger-bg/50 p-3 text-xs">
              <p className="font-medium text-status-danger-fg">
                失败原因：{extraction.error || '整理阶段执行中断，请稍后重试。'}
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
                <span>
                  错误类别：
                  {extraction.errorCategory
                    ? extractionErrorCategoryLabels[extraction.errorCategory]
                    : '处理异常'}
                </span>
                <span>已尝试：{extraction.attempts} 次</span>
                {(extraction.lastAttemptAt || extraction.completedAt) && (
                  <span>
                    上次尝试：
                    {dateTime(
                      extraction.lastAttemptAt ?? extraction.completedAt!,
                    )}
                  </span>
                )}
                <span>run_id：{runId.slice(0, 8)}</span>
                {extraction.requestId && (
                  <span>request_id：{extraction.requestId.slice(0, 8)}</span>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {extraction?.status === 'succeeded' && candidates.length > 0 && (
            <Button size="sm" variant="outline" asChild>
              <Link to={`/candidates?run=${runId}`}>查看候选情报</Link>
            </Button>
          )}
          {(extraction?.outcome === 'empty_no_body' ||
            extraction?.status === 'failed') &&
            writable && (
              <Button size="sm" variant="outline" asChild>
                <Link to={manualComposeHref}>手工补充线索</Link>
              </Button>
            )}
          {(!extraction || extraction.status === 'failed') && writable && (
            <Button
              size="sm"
              variant={extraction?.status === 'failed' ? 'default' : 'outline'}
              disabled={
                create.isPending ||
                !integration.data?.agentConfigured ||
                !integration.data.queueAvailable
              }
              onClick={() => create.mutate()}
            >
              {create.isPending
                ? '提交中…'
                : extraction
                  ? '仅重试整理阶段'
                  : '整理情报'}
            </Button>
          )}
        </div>
      </div>
      {(!extraction || extraction.status === 'failed') && writable && (
        <p className="text-xs text-muted-foreground">
          重试范围说明：点击后仅重新执行“整理情报”阶段，不会重跑网页搜索与研究报告生成；成功后自动按来源与标题去重。
        </p>
      )}
    </section>
  );
}
