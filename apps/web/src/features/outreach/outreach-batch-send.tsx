import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  OUTREACH_SEND_WINDOWS,
  personalizeOutreach,
  personalTemplateInput,
  type PersonalTemplate,
  type OutreachMailTemplate,
  type MagicTattooTemplateId,
  type OutreachBatchSendResult,
  type OutreachMailbox,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, post } from '@/lib/api';

const templateOptions: {
  id: 'random' | MagicTattooTemplateId;
  label: string;
}[] = [
  { id: 'random', label: '随机抽 4 套 HTML 模板（推荐）' },
  { id: 'partnership', label: '合作咨询' },
  { id: 'sponsorship', label: '视频赞助' },
  { id: 'general', label: '通用合作' },
  { id: 'paid', label: '付费合作' },
];

export function BatchSendPanel({
  actorId,
  previewName,
  base,
  creatorIds,
  supportsTemplates,
  admin,
  mailbox,
  onClose,
  onDone,
}: {
  actorId: string;
  previewName?: string;
  base: string;
  creatorIds: string[];
  supportsTemplates: boolean;
  admin: boolean;
  mailbox?: OutreachMailbox;
  onClose: () => void;
  onDone: (result: OutreachBatchSendResult) => void;
}) {
  const [templateSelection, setTemplateSelection] = useState<
    'random' | MagicTattooTemplateId | 'custom'
  >(supportsTemplates ? 'random' : 'custom');
  const [scheduleMode, setScheduleMode] = useState<
    'eastern_random' | 'immediate'
  >('eastern_random');
  const [selectedMailbox, setSelectedMailbox] = useState('');
  const [automatic, setAutomatic] = useState(false);
  const custom = templateSelection === 'custom';
  const client = useQueryClient();
  const queryKey = ['personal-template', base, actorId];
  const path = `${base}/my-template`;
  const personal = useQuery({
    queryKey,
    enabled: custom,
    queryFn: () =>
      api<{
        saved: PersonalTemplate | null;
        sources: Pick<
          OutreachMailTemplate,
          'id' | 'name' | 'subject' | 'body'
        >[];
      }>(path),
  });
  const [draft, setDraft] = useState<PersonalTemplate | null>(null);
  const current = draft ??
    personal.data?.saved ?? { subject: '', body: '', revision: 0 };
  const [preview, setPreview] = useState(false);
  const rendered = personalizeOutreach(current, previewName ?? 'Alex');
  const save = useMutation({
    mutationFn: () => post<PersonalTemplate>(path, current),
    onSuccess: (saved) => {
      client.setQueryData(queryKey, { ...personal.data, saved });
      setDraft(null);
      toast.success('已保存到我的模板，未发送邮件');
    },
  });

  const easternWindowSummary = OUTREACH_SEND_WINDOWS.map(
    (item) => `${item.label} ${item.start}–${item.end}`,
  ).join(' / ');

  const sendableMailboxes = (mailbox?.mailboxes ?? []).filter(
    (item) =>
      item.enabled &&
      item.status === 'connected' &&
      !item.paused &&
      item.dailyLimit > 0,
  );

  const batchSend = useMutation({
    mutationFn: (form: FormData) =>
      post<OutreachBatchSendResult>(`${base}/messages/batch`, {
        creatorIds,
        confirmed: true,
        scheduleMode,
        mailbox: selectedMailbox || undefined,
        templatePool:
          supportsTemplates && templateSelection === 'random'
            ? 'magictattoo'
            : undefined,
        templateId:
          supportsTemplates &&
          templateSelection !== 'random' &&
          templateSelection !== 'custom'
            ? templateSelection
            : undefined,
        subject:
          templateSelection === 'custom'
            ? String(form.get('subject') ?? '')
            : undefined,
        body:
          templateSelection === 'custom'
            ? String(form.get('body') ?? '')
            : undefined,
        followupPlan:
          admin && automatic
            ? {
                mode: 'eastern_random' as const,
                first: String(form.get('first') ?? ''),
                second: String(form.get('second') ?? ''),
                weekdaysOnly: form.get('weekdaysOnly') === 'on',
              }
            : undefined,
      }),
    onSuccess: (result) => onDone(result),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!creatorIds.length || batchSend.isPending) return;
    batchSend.mutate(new FormData(event.currentTarget));
  }

  return (
    <form
      aria-label="批量排期发信"
      className="space-y-3 rounded-lg border bg-card p-3 text-xs"
      onSubmit={handleSubmit}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            批量排期发信（已选 {creatorIds.length} 位创作者）
          </h3>
          <p className="text-muted-foreground">
            系统会为每位创作者独立随机分配发送时间，并在所有已连接的 Google /
            Resend 邮箱间自动均衡分摊额度。
          </p>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          收起
        </Button>
      </div>

      {!sendableMailboxes.length && (
        <p
          role="status"
          className="rounded-md bg-status-warning-bg px-2.5 py-1.5 text-status-warning-fg"
        >
          当前没有已连通且未暂停的正式发件邮箱，请先在顶部「发件池」配置并恢复发信。
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {supportsTemplates && (
          <label className="grid gap-1">
            <span className="font-medium">邮件内容模板</span>
            <select
              value={templateSelection}
              onChange={(event) =>
                setTemplateSelection(
                  event.target.value as
                    'random' | MagicTattooTemplateId | 'custom',
                )
              }
              className="h-8 rounded-md border border-input bg-card px-2 text-xs"
            >
              {templateOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
              <option value="custom">我的自定义模板（纯文本）</option>
            </select>
          </label>
        )}

        <label className="grid gap-1">
          <span className="font-medium">发送时间策略</span>
          <select
            value={scheduleMode}
            onChange={(event) =>
              setScheduleMode(
                event.target.value as 'eastern_random' | 'immediate',
              )
            }
            className="h-8 rounded-md border border-input bg-card px-2 text-xs"
          >
            <option value="eastern_random">
              美东黄金时段随机发（推荐 · {easternWindowSummary}）
            </option>
            <option value="immediate">立即进入队列尽快发出</option>
          </select>
        </label>

        {sendableMailboxes.length > 0 && (
          <label className="grid gap-1 sm:col-span-2">
            <span className="font-medium">发件邮箱分配</span>
            <select
              value={selectedMailbox}
              onChange={(event) => setSelectedMailbox(event.target.value)}
              className="h-8 rounded-md border border-input bg-card px-2 text-xs"
            >
              <option value="">
                自动轮询均衡分配（推荐 · 共 {sendableMailboxes.length}{' '}
                个可用邮箱）
              </option>
              {sendableMailboxes.map((item) => (
                <option key={item.address} value={item.address}>
                  {item.address}（
                  {item.provider === 'gmail' ? 'Google' : 'Resend'} · 今日{' '}
                  {item.sentToday}/{item.dailyLimit}）
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {custom && (
        <fieldset
          className="min-w-0 space-y-2"
          disabled={save.isPending || batchSend.isPending}
        >
          <div className="flex flex-wrap items-center gap-2">
            <strong>我的自定义模板</strong>
            <span className="text-muted-foreground">
              仅自己在当前产品下可用。用 {'{{name}}'} 插入创作者姓名。
            </span>
            {!!personal.data?.sources.length && (
              <select
                className="h-8 rounded-md border bg-card px-2"
                aria-label="复制固定模板"
                value=""
                onChange={(event) => {
                  const source = personal.data?.sources.find(
                    (item) => item.id === event.target.value,
                  );
                  if (
                    source &&
                    (!draft || window.confirm('用模板替换当前未保存的内容？'))
                  )
                    setDraft({
                      subject: source.subject,
                      body: source.body,
                      revision: current.revision,
                    });
                }}
              >
                <option value="" disabled>
                  复制固定模板为纯文本
                </option>
                {personal.data.sources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {personal.isLoading && <p>正在加载个人模板…</p>}
          {personal.error && (
            <p role="alert">
              {personal.error.message}{' '}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void personal.refetch()}
              >
                重试
              </Button>
            </p>
          )}
          <label className="grid gap-1">
            <span className="font-medium">邮件主题</span>
            <Input
              name="subject"
              required
              maxLength={120}
              value={current.subject}
              disabled={personal.isLoading}
              onChange={(event) =>
                setDraft({ ...current, subject: event.target.value })
              }
            />
          </label>
          <label className="grid gap-1">
            <span className="font-medium">邮件正文</span>
            <Textarea
              name="body"
              required
              rows={6}
              maxLength={10000}
              value={current.body}
              disabled={personal.isLoading}
              onChange={(event) =>
                setDraft({ ...current, body: event.target.value })
              }
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                !draft ||
                !personal.data ||
                !personalTemplateInput.safeParse(current).success
              }
              onClick={() => save.mutate()}
            >
              保存我的模板
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-expanded={preview}
              onClick={() => setPreview(!preview)}
            >
              {preview ? '收起预览' : '预览邮件'}
            </Button>
            {draft && (
              <span className="text-muted-foreground">
                尚未保存，发送使用当前内容
              </span>
            )}
          </div>
          {save.error && (
            <p role="alert" className="text-status-danger-fg">
              {save.error.message}{' '}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={async () => {
                  if (
                    window.confirm('放弃未保存的内容并重新加载？') &&
                    (await personal.refetch()).isSuccess
                  ) {
                    setDraft(null);
                    save.reset();
                  }
                }}
              >
                重新加载
              </Button>
            </p>
          )}
          {preview && (
            <div className="space-y-2 rounded-md border p-3 wrap-anywhere">
              <p className="text-muted-foreground">
                {previewName ? `收件人：${previewName}` : '示例收件人：Alex'}
              </p>
              <strong>{rendered.subject}</strong>
              <p className="whitespace-pre-wrap">{rendered.body}</p>
            </div>
          )}
        </fieldset>
      )}

      {admin && (
        <details className="rounded-md border bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer font-medium">
            批量自动跟进设置（可选）
          </summary>
          <div className="mt-2 space-y-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={automatic}
                onChange={(event) => setAutomatic(event.target.checked)}
              />
              未收到回复时自动同线程跟进两次（第 3 天 & 第 7
              天，同样按美东随机时段发送）
            </label>
            {automatic && (
              <div className="grid gap-2 pt-1">
                <label className="flex items-center gap-2">
                  <input name="weekdaysOnly" type="checkbox" />
                  仅周一至周五跟进
                </label>
                <label className="grid gap-1">
                  首次跟进正文
                  <Textarea name="first" required maxLength={10000} />
                </label>
                <label className="grid gap-1">
                  最后一次跟进正文
                  <Textarea name="second" required maxLength={10000} />
                </label>
              </div>
            )}
          </div>
        </details>
      )}

      <label className="flex items-center gap-2">
        <input type="checkbox" required />
        我已确认向所选 {creatorIds.length}{' '}
        位有邮箱创作者发送正式邀约（已发过或退订的会自动跳过）
      </label>

      {batchSend.error && (
        <p role="alert" className="text-status-danger-fg">
          {batchSend.error.message}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={
            !sendableMailboxes.length ||
            batchSend.isPending ||
            (custom &&
              (save.isPending ||
                !personalTemplateInput.safeParse(current).success))
          }
        >
          {batchSend.isPending
            ? '正在加入发送队列…'
            : `确认批量加入发送队列（${creatorIds.length} 封）`}
        </Button>
      </div>
    </form>
  );
}
