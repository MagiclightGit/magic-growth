import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  discoveryRuleInput,
  type CreatorPoolSummary,
  type DiscoveryProposal,
  type DiscoveryRule,
  type DiscoveryRun,
} from '@guangmo/contracts';
import { ErrorState, Loading } from '@/components/page-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, dateTime, post } from '@/lib/api';

const defaults = {
  brief: '',
  name: '',
  keyword: '',
  minSubscribers: 0,
  limit: 10,
  hour: 9,
  minute: 0,
  timezone: 'Asia/Shanghai',
  enabled: false,
  requireEmail: true,
};
const statuses = {
  queued: ['待处理', 'warning'],
  completed: ['已完成', 'success'],
  failed: ['失败', 'danger'],
} as const;

export function DiscoveryRules({
  base,
  writable,
  onCreator,
}: {
  base: string;
  writable: boolean;
  onCreator: (id: string) => void;
}) {
  const endpoint = base + '/discovery';
  const queryKey = ['creator-discovery', base];
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: () =>
      api<{
        rules: DiscoveryRule[];
        runs: DiscoveryRun[];
        youtubeConfigured: boolean;
        campaign?: {
          goal: number;
          added: number;
          searches: number;
          units: number;
        };
      }>(endpoint),
    refetchInterval: 15000,
  });
  const summary = useQuery({
    queryKey: ['outreach-creator-summary', base],
    queryFn: () => api<CreatorPoolSummary>(`${base}/creators/summary`),
    refetchInterval: 15000,
  });
  const [editing, setEditing] = useState<DiscoveryRule | 'new' | null>(null);
  const [runKey, setRunKey] = useState(() => crypto.randomUUID());
  const refresh = () => void client.invalidateQueries({ queryKey });
  const run = useMutation({
    mutationFn: (id: string) =>
      post(`${endpoint}/rules/${id}/run`, { key: runKey }),
    onSuccess: () => {
      setRunKey(crypto.randomUUID());
      refresh();
    },
  });
  const completed = query.data?.runs.find((job) => job.result);
  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
      aria-label="寻找任务"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">寻找任务</h2>
          {query.data?.campaign ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              今日自动新增有邮箱 {query.data.campaign.added} /{' '}
              {query.data.campaign.goal} 位
              {query.data.campaign.added >= query.data.campaign.goal
                ? ' · 已达标'
                : ''}
              {' · 自动搜索 '}
              {query.data.campaign.searches} / 80 次{' · 普通额度预留 '}
              {query.data.campaign.units} / 8000
            </p>
          ) : (
            summary.data && (
              <p className="text-xs text-muted-foreground tabular-nums">
                今日已找到有邮箱创作者 {summary.data.todayWithEmail} / 每日目标{' '}
                {summary.data.dailyEmailGoal} 位 · 当前待首封可发信{' '}
                {summary.data.readyToSend} 位 · 待补邮箱{' '}
                {summary.data.missingEmail} 位
              </p>
            )
          )}
        </div>
        {writable && (
          <Button size="sm" onClick={() => setEditing('new')}>
            新建规则
          </Button>
        )}
      </div>
      {writable && editing && (
        <RuleForm
          key={editing === 'new' ? 'new' : editing.id}
          endpoint={endpoint}
          rule={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
      {query.isPending && <Loading />}
      {query.data && (
        <ul aria-label="数据平台状态" className="flex flex-wrap gap-2">
          <li>
            <Badge variant={query.data.youtubeConfigured ? 'info' : 'warning'}>
              YouTube · {query.data.youtubeConfigured ? '已配置' : '未配置'}
            </Badge>
          </li>
          {['Instagram', 'TikTok', 'X', 'Facebook'].map((platform) => (
            <li key={platform}>
              <Badge variant="neutral">{platform} · 未接入</Badge>
            </li>
          ))}
        </ul>
      )}
      {query.error && (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      )}
      {run.error && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {run.error.message}
        </p>
      )}
      {query.isSuccess && !query.data.rules.length && (
        <p className="text-xs text-muted-foreground">暂无寻找规则</p>
      )}
      {!!query.data?.rules.length && (
        <Table className="min-w-[36rem]">
          <TableHeader>
            <TableRow>
              <TableHead>规则</TableHead>
              <TableHead>搜索与计划</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.data.rules.map((rule) => (
              <TableRow key={rule.id}>
                <TableCell className="whitespace-normal break-words">
                  {rule.name}
                </TableCell>
                <TableCell className="whitespace-normal break-words">
                  <div>{rule.keyword}</div>
                  <div className="text-xs text-muted-foreground">
                    {String(rule.hour).padStart(2, '0')}:
                    {String(rule.minute).padStart(2, '0')} · {rule.timezone} ·
                    版本 {rule.revision}
                    {rule.requireEmail ? ' · 仅入库有邮箱' : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={rule.enabled ? 'success' : 'neutral'}>
                    {rule.enabled ? '已启用' : '已暂停'}
                  </Badge>
                </TableCell>
                <TableCell>
                  {writable && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing(rule)}
                      >
                        编辑
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={run.isPending}
                        onClick={() => run.mutate(rule.id)}
                      >
                        运行一次
                      </Button>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <div className="space-y-2 border-t pt-3">
        <h3 className="text-sm font-semibold">运行记录</h3>
        {query.isSuccess && !query.data.runs.length && (
          <p className="text-xs text-muted-foreground">暂无运行记录</p>
        )}
        {!!query.data?.runs.length && (
          <Table className="min-w-[34rem]">
            <TableHeader>
              <TableRow>
                <TableHead>规则版本</TableHead>
                <TableHead>发起时间</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>结果</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.runs.map((job) => {
                const [label, variant] = statuses[job.status];
                return (
                  <TableRow key={job.id}>
                    <TableCell className="whitespace-normal break-words">
                      {job.snapshot.name} · v{job.snapshot.revision}
                    </TableCell>
                    <TableCell>{dateTime(job.createdAt)}</TableCell>
                    <TableCell>
                      <Badge variant={variant}>{label}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-normal break-words">
                      {job.result ? (
                        <div className="space-y-1">
                          <p>
                            {job.result.pagesSearched
                              ? `翻页 ${job.result.pagesSearched} 次 · `
                              : ''}
                            新频道 {job.result.found} · 达标{' '}
                            {job.result.matched} · 新增 {job.result.added}
                            {job.result.stopReason
                              ? ` · ${job.result.stopReason}`
                              : ''}
                          </p>
                          {job.result.creatorIds.length > 0 && (
                            <details>
                              <summary className="cursor-pointer text-xs text-primary">
                                查看关联创作者
                              </summary>
                              <div className="flex flex-wrap gap-1">
                                {job.result.creatorIds.map((id, index) => (
                                  <Button
                                    key={id}
                                    size="sm"
                                    variant="link"
                                    onClick={() => onCreator(id)}
                                  >
                                    创作者 {index + 1}
                                  </Button>
                                ))}
                              </div>
                            </details>
                          )}
                        </div>
                      ) : (
                        (job.error ?? '等待 Worker')
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {completed && (
          <p className="text-xs text-muted-foreground">
            最近完成于 {dateTime(completed.finishedAt ?? completed.createdAt)}
          </p>
        )}
      </div>
    </section>
  );
}

function RuleForm({
  endpoint,
  rule,
  onClose,
  onSaved,
}: {
  endpoint: string;
  rule?: DiscoveryRule;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [validation, setValidation] = useState('');
  const values = rule ?? defaults;
  const [brief, setBrief] = useState(values.brief ?? '');
  const [keyword, setKeyword] = useState(values.keyword);
  const [minimum, setMinimum] = useState(String(values.minSubscribers));
  const [requireEmail, setRequireEmail] = useState(
    Boolean(values.requireEmail),
  );
  const proposal = useMutation({
    mutationFn: (description: string) =>
      post<DiscoveryProposal>(endpoint + '/propose', { brief: description }),
    onSuccess: (result) => {
      setKeyword(result.keyword);
      if (result.minSubscribers !== null)
        setMinimum(String(result.minSubscribers));
    },
  });
  const save = useMutation({
    mutationFn: (input: typeof defaults) =>
      rule
        ? api(`${endpoint}/rules/${rule.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ ...input, revision: rule.revision }),
          })
        : post(`${endpoint}/rules`, input),
    onSuccess: onSaved,
  });
  return (
    <form
      aria-label="编辑寻找规则"
      className="space-y-2 rounded-md border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (save.isPending) return;
        const fields = new FormData(event.currentTarget);
        const result = discoveryRuleInput.safeParse({
          brief,
          name: fields.get('name'),
          keyword: fields.get('keyword'),
          timezone: fields.get('timezone'),
          minSubscribers: Number(fields.get('minSubscribers')),
          limit: Number(fields.get('limit')),
          hour: Number(fields.get('hour')),
          minute: Number(fields.get('minute')),
          enabled: fields.has('enabled'),
          requireEmail: fields.has('requireEmail'),
        });
        setValidation(
          result.success
            ? ''
            : result.error.issues.map((issue) => issue.message).join('；'),
        );
        if (result.success) save.mutate(result.data);
      }}
    >
      <label className="block space-y-1 text-xs">
        <span>想找什么样的创作者</span>
        <Textarea
          value={brief}
          maxLength={1500}
          disabled={proposal.isPending}
          onChange={(event) => {
            setBrief(event.target.value);
            proposal.reset();
          }}
        />
      </label>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!brief.trim() || proposal.isPending || save.isPending}
        onClick={() => proposal.mutate(brief)}
      >
        {proposal.isPending ? '正在解析…' : '生成规则草案'}
      </Button>
      {proposal.error && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {proposal.error.message}
        </p>
      )}
      {proposal.data && (
        <div role="status" className="space-y-1 text-xs text-muted-foreground">
          <p>请核对关键词和订阅数后保存。</p>
          {proposal.data.unresolved.length > 0 && (
            <p>当前规则未覆盖的条件：{proposal.data.unresolved.join('、')}</p>
          )}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-xs">
          <span>规则名称</span>
          <Input
            name="name"
            required
            maxLength={100}
            defaultValue={values.name}
          />
        </label>
        <label className="space-y-1 text-xs">
          <span>YouTube 关键词</span>
          <Input
            name="keyword"
            required
            maxLength={160}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </label>
        <label className="space-y-1 text-xs">
          <span>最低订阅数（0 为不限）</span>
          <Input
            name="minSubscribers"
            type="number"
            min={0}
            max={1000000000}
            required
            value={minimum}
            onChange={(event) => setMinimum(event.target.value)}
          />
        </label>
        <label className="space-y-1 text-xs">
          <span>
            {requireEmail
              ? '每日目标有邮箱人数（最多 50）'
              : '每次入库上限（最多 50）'}
          </span>
          <Input
            name="limit"
            type="number"
            min={1}
            max={50}
            required
            defaultValue={values.limit}
          />
        </label>
        <label className="space-y-1 text-xs">
          <span>小时</span>
          <Input
            name="hour"
            type="number"
            min={0}
            max={23}
            required
            defaultValue={values.hour}
          />
        </label>
        <label className="space-y-1 text-xs">
          <span>分钟</span>
          <Input
            name="minute"
            type="number"
            min={0}
            max={59}
            required
            defaultValue={values.minute}
          />
        </label>
        <label className="space-y-1 text-xs">
          <span>时区</span>
          <Input
            name="timezone"
            required
            maxLength={100}
            defaultValue={values.timezone}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" name="enabled" defaultChecked={values.enabled} />
        启用每日寻找
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          name="requireEmail"
          checked={requireEmail}
          onChange={(event) => setRequireEmail(event.target.checked)}
        />
        仅入库有公开邮箱的创作者（自动翻页扫描频道简介、近期视频简介与主页外链，直至达成每日目标）
      </label>
      {(validation || save.error) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {validation || save.error?.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending || proposal.isPending}>
          保存规则
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
      </div>
    </form>
  );
}
