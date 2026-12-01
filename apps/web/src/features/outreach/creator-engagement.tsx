import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  cooperationStages,
  creatorEngagementInput,
  type ContactVerification,
  type Creator,
  type CreatorEngagement,
  type PublicContactSuggestion,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, dateTime, post } from '@/lib/api';

const verificationStatuses = {
  pending: ['待核验', 'info'],
  valid: ['核验通过', 'success'],
  invalid: ['无效', 'danger'],
  accept_all: ['域名接受所有地址', 'warning'],
  webmail: ['公共邮箱，待确认', 'warning'],
  disposable: ['临时邮箱', 'warning'],
  unknown: ['结果未知', 'warning'],
  blocked: ['核验受阻', 'warning'],
  unconfigured: ['未配置核验服务', 'neutral'],
  failed: ['核验失败', 'danger'],
} as const;

export function CreatorEngagementForm({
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
  const client = useQueryClient();
  const [validation, setValidation] = useState('');
  const [record, setRecord] = useState(creator.engagement);
  const [email, setEmail] = useState(record?.contact?.email ?? '');
  const [source, setSource] = useState(record?.contact?.source ?? '');
  const contacts = useMutation({
    mutationFn: () =>
      api<PublicContactSuggestion[]>(
        `${base}/creators/${creator.id}/public-contacts`,
      ),
  });
  const verify = useMutation({
    mutationFn: () =>
      post<ContactVerification>(
        `${base}/creators/${creator.id}/contact-verification`,
        {},
      ),
    onSuccess: () =>
      client.invalidateQueries({
        queryKey: ['outreach-detail', base, creator.id],
      }),
  });
  const verification =
    creator.contactVerification?.email === email
      ? creator.contactVerification
      : verify.data?.email === email
        ? verify.data
        : null;
  const save = useMutation({
    mutationFn: (input: CreatorEngagement) =>
      api<CreatorEngagement>(`${base}/creators/${creator.id}/engagement`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: (saved) => {
      setRecord(saved);
      onSaved(saved);
    },
  });
  const field = (
    name: string,
    label: string,
    value = '',
    options: { maxLength?: number; type?: string; multiline?: boolean } = {},
  ) => {
    const props = {
      id: `${formId}-${name}`,
      name,
      defaultValue: value,
      maxLength: options.maxLength,
    };
    return (
      <div className="min-w-0 space-y-1">
        <label className="block text-xs" htmlFor={props.id}>
          {label}
        </label>
        {options.multiline ? (
          <Textarea {...props} />
        ) : (
          <Input {...props} type={options.type} />
        )}
      </div>
    );
  };
  const selectClass =
    'h-8 w-full rounded-md border border-input bg-card px-2 text-sm';
  return (
    <form
      aria-label="商务联系与合作"
      className="min-w-0 space-y-3 border-t pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const value = (name: string) => String(fields.get(name) ?? '').trim();
        const draft = { subject: value('subject'), body: value('body') };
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
            ([name, value]) => name !== 'stage' && value,
          )
        ) {
          setValidation('请先选择合作阶段');
          return;
        }
        const parsed = creatorEngagementInput.safeParse({
          revision: record?.revision ?? 0,
          contact:
            value('email') || value('source')
              ? {
                  email: value('email'),
                  source: value('source'),
                  kind: value('kind'),
                }
              : null,
          draft: draft.subject || draft.body ? draft : null,
          cooperation: cooperation.stage ? cooperation : null,
        });
        setValidation(
          parsed.success ? '' : '请检查商务邮箱、来源网址和合作信息后再保存',
        );
        if (parsed.success && writable && !save.isPending)
          save.mutate(parsed.data);
      }}
    >
      <fieldset
        disabled={!writable || save.isPending}
        className="min-w-0 space-y-2"
      >
        <legend className="mb-1 text-sm font-semibold">商务联系</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span>商务邮箱</span>
            <Input
              name="email"
              type="email"
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-xs">
            <span>公开商务来源网址</span>
            <Input
              name="source"
              type="url"
              maxLength={2000}
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
          </label>
          <div className="space-y-1">
            <label className="block text-xs" htmlFor={`${formId}-kind`}>
              联系人类型
            </label>
            <select
              id={`${formId}-kind`}
              name="kind"
              defaultValue={record?.contact?.kind ?? '未知'}
              className={selectClass}
            >
              {['本人', '经纪人', '工作室', '未知'].map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
          </div>
        </div>
        {writable && creator.youtubeSource && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={contacts.isPending}
            onClick={() => contacts.mutate()}
          >
            {contacts.isPending ? '正在查找…' : '在 YouTube 公开简介查找'}
          </Button>
        )}
        {contacts.error && (
          <p role="alert" className="text-xs text-status-danger-fg">
            {contacts.error.message}
          </p>
        )}
        {contacts.data?.length === 0 && (
          <p role="status" className="text-xs text-muted-foreground">
            公开简介未找到带商务说明的邮箱，可手动补录。
          </p>
        )}
        {!!contacts.data?.length && (
          <ul aria-label="公开商务邮箱候选" className="space-y-2">
            {contacts.data.map((item) => (
              <li key={item.email} className="rounded-md border p-2 text-xs">
                <a
                  href={item.source}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-primary hover:underline"
                >
                  {item.email}
                </a>
                <p className="my-1 break-words text-muted-foreground">
                  {item.excerpt}
                </p>
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setEmail(item.email);
                    setSource(item.source);
                  }}
                >
                  使用这个地址
                </Button>
              </li>
            ))}
          </ul>
        )}
        {record?.contact && (
          <div className="flex flex-wrap items-center gap-2" role="status">
            {verification ? (
              <>
                <Badge variant={verificationStatuses[verification.status][1]}>
                  {verificationStatuses[verification.status][0]}
                </Badge>
                {verification.checkedAt && (
                  <span className="text-xs text-muted-foreground">
                    {dateTime(verification.checkedAt)}
                  </span>
                )}
              </>
            ) : (
              <span className="text-xs text-muted-foreground">
                邮箱可达性待核验。
              </span>
            )}
            {writable && email === record.contact.email && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  verify.isPending || verification?.status === 'pending'
                }
                onClick={() => verify.mutate()}
              >
                用 Hunter 核验邮箱
              </Button>
            )}
          </div>
        )}
        {verify.error && (
          <p role="alert" className="text-xs text-status-danger-fg">
            {verify.error.message}
          </p>
        )}
      </fieldset>
      <fieldset
        disabled={!writable || save.isPending}
        className="min-w-0 space-y-2"
      >
        <legend className="mb-1 text-sm font-semibold">邀约草稿</legend>
        {field('subject', '主题', record?.draft?.subject, { maxLength: 120 })}
        {field('body', '正文', record?.draft?.body, {
          multiline: true,
          maxLength: 10000,
        })}
      </fieldset>
      <fieldset
        disabled={!writable || save.isPending}
        className="min-w-0 space-y-2"
      >
        <legend className="mb-1 text-sm font-semibold">合作进展</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-xs" htmlFor={`${formId}-stage`}>
              阶段
            </label>
            <select
              id={`${formId}-stage`}
              name="stage"
              defaultValue={record?.cooperation?.stage ?? ''}
              className={selectClass}
            >
              <option value="">未开始</option>
              {cooperationStages.map((stage) => (
                <option key={stage}>{stage}</option>
              ))}
            </select>
          </div>
          {field('quote', '报价及币种', record?.cooperation?.quote, {
            maxLength: 100,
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
          })}
          {field('deliverables', '交付物', record?.cooperation?.deliverables, {
            multiline: true,
            maxLength: 1000,
          })}
          {field('usageRights', '使用权', record?.cooperation?.usageRights, {
            multiline: true,
            maxLength: 1000,
          })}
        </div>
        {field('note', '进展备注', record?.cooperation?.note, {
          multiline: true,
          maxLength: 2000,
        })}
      </fieldset>
      {(validation || save.error) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {validation || save.error?.message}
        </p>
      )}
      {writable && (
        <Button type="submit" disabled={save.isPending}>
          保存建联资料
        </Button>
      )}
    </form>
  );
}
