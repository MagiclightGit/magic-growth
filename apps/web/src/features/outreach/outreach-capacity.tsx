import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { OutreachMailbox } from '@guangmo/contracts';

const assumptions = [
  { name: 'target', label: '目标量 / 日', value: 220, min: 1, max: 10000 },
  { name: 'per', label: '每邮箱日额度', value: 25, min: 1, max: 300 },
  { name: 'first', label: '首次跟进比例（%）', value: 80, min: 0, max: 100 },
  { name: 'second', label: '二次跟进比例（%）', value: 65, min: 0, max: 100 },
  { name: 'yield', label: '候选合格率（%）', value: 35, min: 1, max: 100 },
  { name: 'reply', label: '回复率（%）', value: 8, min: 0, max: 100 },
  {
    name: 'interest',
    label: '回复中有意向占比（%）',
    value: 40,
    min: 0,
    max: 100,
  },
  { name: 'minutes', label: '每人首次处理分钟', value: 12, min: 0, max: 480 },
  { name: 'staff', label: '每日可用人工分钟', value: 120, min: 0, max: 10000 },
] as const;

type Inputs = Record<(typeof assumptions)[number]['name'], number> & {
  basis: 'total' | 'new';
};

const defaults: Inputs = {
  basis: 'total',
  target: 220,
  per: 25,
  first: 80,
  second: 65,
  yield: 35,
  reply: 8,
  interest: 40,
  minutes: 12,
  staff: 120,
};

export function OutreachCapacity({ mailbox }: { mailbox?: OutreachMailbox }) {
  const [inputs, setInputs] = useState(defaults);
  const factor = 100 + inputs.first + inputs.second;
  const contacts =
    inputs.basis === 'new'
      ? inputs.target
      : Math.floor((inputs.target * 100) / factor);
  const total =
    inputs.basis === 'new'
      ? Math.ceil((contacts * factor) / 100)
      : inputs.target;
  const expectedInterest = (contacts * inputs.reply * inputs.interest) / 10000;
  const minutes = Math.ceil(expectedInterest * inputs.minutes);
  const capacity =
    mailbox?.status === 'connected' && !mailbox.paused
      ? mailbox.creatorDailyLimit
      : 0;
  const rows = [
    ['首次联系 / 日', contacts],
    ['总发送 / 日', total],
    ['理论邮箱数', Math.ceil(total / inputs.per)],
    ['候选需求 / 日', Math.ceil((contacts * 100) / inputs.yield)],
    ['预计有意向 / 日', expectedInterest.toFixed(1)],
    ['预计首次处理分钟 / 日', minutes],
  ];
  return (
    <section
      aria-labelledby="outreach-capacity-heading"
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
    >
      <h2 id="outreach-capacity-heading" className="text-sm font-semibold">
        发送容量
      </h2>
      <form
        aria-label="容量测算参数"
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const basis = fields.get('basis') === 'new' ? 'new' : 'total';
          const values = { ...defaults, basis } satisfies Inputs;
          for (const field of assumptions)
            values[field.name] = Number(fields.get(field.name));
          setInputs(values);
        }}
      >
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <div className="space-y-1 text-xs">
            <label htmlFor="outreach-capacity-basis">目标口径</label>
            <select
              id="outreach-capacity-basis"
              name="basis"
              defaultValue={inputs.basis}
              className="block h-8 w-full rounded-md border border-input bg-card px-2 text-sm"
            >
              <option value="total">总发送</option>
              <option value="new">首次联系</option>
            </select>
          </div>
          {assumptions.map(({ name, label, min, max }) => (
            <label key={name} className="space-y-1 text-xs">
              <span>{label}</span>
              <Input
                name={name}
                type="number"
                required
                min={min}
                max={max}
                defaultValue={inputs[name]}
              />
            </label>
          ))}
        </div>
        <Button type="submit" variant="outline">
          更新测算
        </Button>
      </form>
      <div role="status" className="space-y-2 border-t pt-3">
        <p className="text-xs text-muted-foreground">
          以下结果基于输入假设，用于测算稳态容量。
        </p>
        <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge variant={minutes > inputs.staff ? 'warning' : 'neutral'}>
            {minutes > inputs.staff ? '预计超出人工预算' : '预计在人工预算内'}
          </Badge>
          {mailbox && (
            <Badge variant={capacity < total ? 'warning' : 'neutral'}>
              当前已启用正式日额度 {capacity} · 缺口{' '}
              {Math.max(0, total - capacity)}
            </Badge>
          )}
        </div>
      </div>
    </section>
  );
}
