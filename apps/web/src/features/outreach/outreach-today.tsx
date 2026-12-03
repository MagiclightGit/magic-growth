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
  navigate: (view: string, contactTab?: 'available' | 'missing') => void;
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
          <dl className="grid grid-cols-2 gap-3 border-b pb-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {(
              [
                [
                  '今日新增有邮箱 / 目标',
                  today.data.dailyEmailGoal > 0
                    ? `${today.data.newCreatorsWithEmail} / ${today.data.dailyEmailGoal}`
                    : `${today.data.newCreatorsWithEmail}（未设目标）`,
                ],
                ['待首封可发信', today.data.readyToSend],
                ['待补邮箱', today.data.missingEmail],
                ['今日已发送', today.data.sent],
                ['今日回信', today.data.inbound],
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
            <Button size="sm" onClick={() => navigate('creators', 'available')}>
              去发信（待首封 {today.data.readyToSend}）
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate('creators', 'missing')}
            >
              待补邮箱 {today.data.missingEmail}
            </Button>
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
              调整每日寻人目标
              {today.data.failedRuns > 0
                ? ` · 失败 ${today.data.failedRuns}`
                : ''}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            今日数据按北京时间统计（今日共新增创作者 {today.data.newCreators}{' '}
            位，其中 {today.data.newCreatorsWithEmail} 位有公开邮箱）。
          </p>
        </>
      )}
    </section>
  );
}
