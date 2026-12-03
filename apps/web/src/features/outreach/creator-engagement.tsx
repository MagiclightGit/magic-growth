import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  cooperationStages,
  creatorEngagementInput,
  type Creator,
  type CreatorEngagement,
  type PublicContactSuggestion,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';

const selectClass =
  'h-8 w-full rounded-md border border-input bg-card px-2 text-sm';

export function ContactSection({
  creator,
  base,
  writable,
  compact = false,
  submitLabel,
  onSaved,
}: {
  creator: Creator;
  base: string;
  writable: boolean;
  compact?: boolean;
  submitLabel?: string;
  onSaved: (record: CreatorEngagement) => void;
}) {
  const formId = useId();
  const record = creator.engagement;
  const [validation, setValidation] = useState('');
  const [email, setEmail] = useState(
    record?.contact?.email ?? creator.email ?? '',
  );
  const [source, setSource] = useState(
    record?.contact?.source ?? creator.link ?? '',
  );
  const [kind, setKind] = useState<
    NonNullable<CreatorEngagement['contact']>['kind']
  >(record?.contact?.kind ?? '未知');

  const contacts = useMutation({
    mutationFn: () =>
      api<PublicContactSuggestion[]>(
        `${base}/creators/${creator.id}/public-contacts`,
      ),
  });

  const save = useMutation({
    mutationFn: (input: CreatorEngagement) =>
      api<CreatorEngagement>(`${base}/creators/${creator.id}/engagement`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: (saved) => {
      onSaved(saved);
    },
  });

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEmail = email.trim();
    const trimmedSource = (source.trim() || creator.link || '').trim();
    const parsed = creatorEngagementInput.safeParse({
      revision: record?.revision ?? 0,
      contact: trimmedEmail
        ? {
            email: trimmedEmail,
            source: trimmedSource,
            kind,
          }
        : null,
      draft: record?.draft ?? null,
      cooperation: record?.cooperation ?? null,
    });
    if (!parsed.success) {
      setValidation('请填写有效的收件邮箱和来源网址（需以 http/https 开头）');
      return;
    }
    setValidation('');
    if (writable && !save.isPending) save.mutate(parsed.data);
  }

  return (
    <form
      aria-label="联系资料"
      className={
        compact
          ? 'min-w-0 space-y-3 rounded-md border border-primary/25 bg-primary-soft/40 p-3'
          : 'min-w-0 space-y-3'
      }
      onSubmit={handleSubmit}
    >
      {compact && (
        <div className="space-y-0.5">
          <p className="text-[13px] font-medium text-foreground">
            发信前先确认收件邮箱
          </p>
          <p className="text-xs text-muted-foreground">
            {creator.email
              ? '已自动带入录入时填写的邮箱和创作者主页，核对无误后点击确认即可开始写信。'
              : '填写创作者的收件邮箱后即可直接发信，来源默认使用创作者主页链接。'}
          </p>
        </div>
      )}
      <fieldset
        disabled={!writable || save.isPending}
        className="min-w-0 space-y-3"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground">收件邮箱</span>
            <Input
              name="email"
              type="email"
              required={compact}
              placeholder="name@example.com"
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-foreground">
              邮箱来源网址（默认主页）
            </span>
            <Input
              name="source"
              type="url"
              placeholder={creator.link}
              maxLength={2000}
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
          </label>
          {!compact && (
            <div className="space-y-1">
              <label
                className="block text-xs font-medium text-foreground"
                htmlFor={`${formId}-kind`}
              >
                联系人身份
              </label>
              <select
                id={`${formId}-kind`}
                name="kind"
                value={kind}
                onChange={(event) =>
                  setKind(
                    event.target.value as NonNullable<
                      CreatorEngagement['contact']
                    >['kind'],
                  )
                }
                className={selectClass}
              >
                {(['本人', '经纪人', '工作室', '未知'] as const).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {writable && creator.youtubeSource && (
          <div className="space-y-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={contacts.isPending}
              onClick={() => contacts.mutate()}
            >
              {contacts.isPending
                ? '正在查找公开简介…'
                : '从 YouTube 公开简介查找邮箱'}
            </Button>
            {contacts.error && (
              <p role="alert" className="text-xs text-status-danger-fg">
                {contacts.error.message}
              </p>
            )}
            {contacts.data?.length === 0 && (
              <p role="status" className="text-xs text-muted-foreground">
                公开简介里没找到带商务说明的邮箱，可以直接手动填写。
              </p>
            )}
            {!!contacts.data?.length && (
              <ul aria-label="公开商务邮箱候选" className="space-y-2">
                {contacts.data.map((item) => (
                  <li
                    key={item.email}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card p-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <a
                        href={item.source}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium break-all text-primary hover:underline"
                      >
                        {item.email}
                      </a>
                      <p className="break-words text-muted-foreground">
                        {item.excerpt}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setEmail(item.email);
                        setSource(item.source);
                      }}
                    >
                      填入此邮箱
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </fieldset>

      {(validation || save.error) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {validation || save.error?.message}
        </p>
      )}
      {writable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={save.isPending}>
            {save.isPending
              ? '保存中…'
              : (submitLabel ??
                (compact ? '保存邮箱并继续写信' : '保存联系资料'))}
          </Button>
        </div>
      )}
    </form>
  );
}

export function CooperationSection({
  creator,
  base,
  writable,
  onSaved,
}: {
  creator: Creator;
  base: string;
  writable: boolean;
  onSaved: (record: CreatorEngagement) => void;
}) {
  const formId = useId();
  const record = creator.engagement;
  const [validation, setValidation] = useState('');

  const save = useMutation({
    mutationFn: (input: CreatorEngagement) =>
      api<CreatorEngagement>(`${base}/creators/${creator.id}/engagement`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: (saved) => {
      onSaved(saved);
    },
  });

  const field = (
    name: string,
    label: string,
    value = '',
    options: {
      maxLength?: number;
      type?: string;
      multiline?: boolean;
      placeholder?: string;
    } = {},
  ) => {
    const props = {
      id: `${formId}-${name}`,
      name,
      defaultValue: value,
      maxLength: options.maxLength,
      placeholder: options.placeholder,
    };
    return (
      <div className="min-w-0 space-y-1">
        <label
          className="block text-xs font-medium text-foreground"
          htmlFor={props.id}
        >
          {label}
        </label>
        {options.multiline ? (
          <Textarea {...props} rows={2} />
        ) : (
          <Input {...props} type={options.type} />
        )}
      </div>
    );
  };

  return (
    <form
      aria-label="合作进展"
      className="min-w-0 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const value = (name: string) => String(fields.get(name) ?? '').trim();
        const cooperation = {
          stage: value('stage'),
          quote: value('quote'),
          deliverables: value('deliverables'),
          usageRights: value('usageRights'),
          contract: value('contract'),
          nextFollowup: value('nextFollowup'),
          note: value('note'),
        };
        if (
          !cooperation.stage &&
          Object.entries(cooperation).some(
            ([key, item]) => key !== 'stage' && item,
          )
        ) {
          setValidation('请先选择一个合作阶段，再保存报价或合同等信息');
          return;
        }
        const parsed = creatorEngagementInput.safeParse({
          revision: record?.revision ?? 0,
          contact: record?.contact ?? null,
          draft: record?.draft ?? null,
          cooperation: cooperation.stage ? cooperation : null,
        });
        setValidation(
          parsed.success
            ? ''
            : '请检查合同链接（需 http/https）或日期格式后再保存',
        );
        if (parsed.success && writable && !save.isPending)
          save.mutate(parsed.data);
      }}
    >
      <fieldset
        disabled={!writable || save.isPending}
        className="min-w-0 space-y-3"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label
              className="block text-xs font-medium text-foreground"
              htmlFor={`${formId}-stage`}
            >
              合作阶段
            </label>
            <select
              id={`${formId}-stage`}
              name="stage"
              defaultValue={record?.cooperation?.stage ?? ''}
              className={selectClass}
            >
              <option value="">未开始</option>
              {cooperationStages.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
          </div>
          {field('quote', '报价及币种', record?.cooperation?.quote, {
            maxLength: 100,
            placeholder: '例如：$500 USD',
          })}
          {field(
            'nextFollowup',
            '下次跟进日期',
            record?.cooperation?.nextFollowup,
            { type: 'date' },
          )}
          {field('contract', '合同链接', record?.cooperation?.contract, {
            type: 'url',
            maxLength: 2000,
            placeholder: 'https://...',
          })}
          {field('deliverables', '交付物', record?.cooperation?.deliverables, {
            multiline: true,
            maxLength: 1000,
            placeholder: '例如：1 条 60 秒 TikTok 视频 + 置顶评论',
          })}
          {field('usageRights', '使用权', record?.cooperation?.usageRights, {
            multiline: true,
            maxLength: 1000,
            placeholder: '例如：90 天信息流投放授权',
          })}
        </div>
        {field('note', '进展备注', record?.cooperation?.note, {
          multiline: true,
          maxLength: 2000,
          placeholder: '记录沟通要点、对方诉求或排期信息',
        })}
      </fieldset>
      {(validation || save.error) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {validation || save.error?.message}
        </p>
      )}
      {writable && (
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? '保存中…' : '保存合作进展'}
        </Button>
      )}
    </form>
  );
}
