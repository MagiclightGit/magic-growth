import { useQuery } from '@tanstack/react-query';
import type { OutreachToday as Today } from '@guangmo/contracts';
import { ErrorState, Loading } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

export function OutreachToday({
  base,
  navigate,
}: {
  base: string;
  navigate: (view: string) => void;
}) {
  const today = useQuery({
    queryKey: ['outreach-today', base],
    queryFn: () => api<Today>(base + '/today'),
    refetchInterval: 15000,
  });
  return (
    <section
      aria-label="今日工作台"
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
    >
      <h2 className="text-sm font-semibold">今日工作台</h2>
      {today.isPending && <Loading />}
      {today.error && (
        <ErrorState error={today.error} retry={() => void today.refetch()} />
      )}
      {today.data && (
        <>
          <dl className="grid grid-cols-2 gap-3 border-b pb-3 text-sm sm:grid-cols-5">
            {(
              [
                ['新增创作者', today.data.newCreators],
                ['已发送', today.data.sent],
                ['已同步回信', today.data.inbound],
                ['标记有意向的创作者', today.data.interested],
                ['累计已达成合作', today.data.agreements],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate('decisions')}
            >
              我的待处理回信 {today.data.personalDecisions}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate('discovery')}
            >
              今日寻找失败 {today.data.failedRuns}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            今日数据按北京时间统计。
          </p>
        </>
      )}
    </section>
  );
}
