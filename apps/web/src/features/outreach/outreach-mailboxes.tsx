import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  gmailMailboxCreateInput,
  gmailMailboxReplaceInput,
  gmailMailboxUpdateInput,
  type OutreachMailbox,
  type OutreachMailboxItem,
} from '@guangmo/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, post } from '@/lib/api';

const mailboxStatusMap = {
  unconfigured: ['未配置', 'neutral'],
  pending: ['待检查', 'info'],
  connected: ['已连接', 'success'],
  failed: ['失败', 'danger'],
} as const;

type PanelMode =
  | { kind: 'add' }
  | { kind: 'edit'; item: OutreachMailboxItem }
  | { kind: 'replace'; item: OutreachMailboxItem }
  | null;

export function MailboxStatus({
  mailbox,
  admin,
}: {
  mailbox: OutreachMailbox;
  admin: boolean;
}) {
  const client = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState<PanelMode>(null);
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');

  const items = mailbox.mailboxes ?? [];
  const enabledItems = items.filter((item) => item.enabled);
  const sendableItems = enabledItems.filter(
    (item) => item.status === 'connected' && !item.paused,
  );

  const syncMailbox = (data: OutreachMailbox, message?: string) => {
    client.setQueryData(['outreach-mailbox'], data);
    if (message) setNotice(message);
    setFormError('');
  };

  const pauseAll = useMutation({
    mutationFn: (paused: boolean) =>
      post<OutreachMailbox>('/outreach/mailbox/pause', { paused }),
    onSuccess: (data) =>
      syncMailbox(data, data.paused ? '发件池已暂停。' : '发件池已恢复发信。'),
  });

  const toggleSingle = useMutation({
    mutationFn: ({ address, paused }: { address: string; paused: boolean }) =>
      post<OutreachMailbox>('/outreach/mailbox/pause', { address, paused }),
    onSuccess: (data, vars) =>
      syncMailbox(
        data,
        vars.paused
          ? `已暂停 ${vars.address}。`
          : `已恢复 ${vars.address} 发信。`,
      ),
  });

  const addGmail = useMutation({
    mutationFn: (body: ReturnType<typeof gmailMailboxCreateInput.parse>) =>
      post<OutreachMailbox>('/outreach/mailboxes/gmail', body),
    onSuccess: (data, vars) => {
      setPanel(null);
      setExpanded(true);
      syncMailbox(
        data,
        `已添加 ${vars.address}，Worker 将在几秒内自动校验 SMTP/IMAP 连接。`,
      );
    },
  });

  const updateGmail = useMutation({
    mutationFn: ({
      address,
      body,
    }: {
      address: string;
      body: ReturnType<typeof gmailMailboxUpdateInput.parse>;
    }) =>
      api<OutreachMailbox>(
        `/outreach/mailboxes/gmail/${encodeURIComponent(address)}`,
        { method: 'PATCH', body: JSON.stringify(body) },
      ),
    onSuccess: (data, vars) => {
      setPanel(null);
      syncMailbox(data, `已更新 ${vars.address} 的发件箱配置。`);
    },
  });

  const replaceGmail = useMutation({
    mutationFn: ({
      oldAddress,
      body,
    }: {
      oldAddress: string;
      body: ReturnType<typeof gmailMailboxReplaceInput.parse>;
    }) =>
      post<{ mailbox: OutreachMailbox; migratedCount: number }>(
        `/outreach/mailboxes/gmail/${encodeURIComponent(oldAddress)}/replace`,
        body,
      ),
    onSuccess: ({ mailbox: next, migratedCount }, vars) => {
      setPanel(null);
      syncMailbox(
        next,
        `已将 ${vars.oldAddress} 替换为 ${vars.body.newAddress}` +
          (migratedCount > 0
            ? `，并自动迁移了 ${migratedCount} 封未发排队邮件。`
            : '，Worker 将自动校验新邮箱连接。'),
      );
    },
  });

  const removeGmail = useMutation({
    mutationFn: (address: string) =>
      api<{
        mailbox: OutreachMailbox;
        deleted: boolean;
        migratedCount: number;
      }>(
        `/outreach/mailboxes/gmail/${encodeURIComponent(address)}?migrateQueued=true`,
        { method: 'DELETE' },
      ),
    onSuccess: ({ mailbox: next, deleted, migratedCount }, address) => {
      if (panel && 'item' in panel && panel.item.address === address) {
        setPanel(null);
      }
      syncMailbox(
        next,
        `${deleted ? '已移除' : '已停用'} ${address}` +
          (migratedCount > 0
            ? `，并将 ${migratedCount} 封未发排队邮件转移至其他可用邮箱。`
            : '。'),
      );
    },
  });

  const mutationError =
    pauseAll.error ??
    toggleSingle.error ??
    addGmail.error ??
    updateGmail.error ??
    replaceGmail.error ??
    removeGmail.error;

  function submitAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const parsed = gmailMailboxCreateInput.safeParse({
      address: fields.get('address'),
      displayName: fields.get('displayName'),
      appPassword: fields.get('appPassword'),
      dailyLimit: fields.get('dailyLimit'),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues.map((i) => i.message).join('；'));
      return;
    }
    setFormError('');
    addGmail.mutate(parsed.data);
  }

  function submitEdit(address: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const parsed = gmailMailboxUpdateInput.safeParse({
      displayName: fields.get('displayName'),
      appPassword: fields.get('appPassword'),
      dailyLimit: fields.get('dailyLimit'),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues.map((i) => i.message).join('；'));
      return;
    }
    setFormError('');
    updateGmail.mutate({ address, body: parsed.data });
  }

  function submitReplace(
    oldAddress: string,
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const parsed = gmailMailboxReplaceInput.safeParse({
      newAddress: fields.get('newAddress'),
      displayName: fields.get('displayName'),
      appPassword: fields.get('appPassword'),
      dailyLimit: fields.get('dailyLimit'),
      migrateQueued: fields.has('migrateQueued'),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues.map((i) => i.message).join('；'));
      return;
    }
    setFormError('');
    replaceGmail.mutate({ oldAddress, body: parsed.data });
  }

  return (
    <section
      className="min-w-0 space-y-2 rounded-lg border bg-card p-3"
      aria-label="发件池管理"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">发件池</h2>
        <Badge variant={mailboxStatusMap[mailbox.status][1]}>
          {mailboxStatusMap[mailbox.status][0]}
        </Badge>
        {mailbox.paused && <Badge variant="warning">已暂停</Badge>}
        <span className="text-xs text-muted-foreground tabular-nums">
          可用 {sendableItems.length} / {enabledItems.length} 个邮箱 ·
          正式日额度 {mailbox.creatorDailyLimit} 封
        </span>
        {admin && (
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant={panel?.kind === 'add' ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => {
                setFormError('');
                setPanel(panel?.kind === 'add' ? null : { kind: 'add' });
              }}
            >
              添加 Google 邮箱
            </Button>
            <Button
              type="button"
              variant={expanded ? 'secondary' : 'outline'}
              size="sm"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? '收起发件箱' : '管理发件箱'}
            </Button>
            {enabledItems.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  pauseAll.isPending ||
                  (mailbox.paused && mailbox.status !== 'connected')
                }
                onClick={() => pauseAll.mutate(!mailbox.paused)}
              >
                {mailbox.paused ? '恢复发信' : '全部暂停'}
              </Button>
            )}
          </div>
        )}
      </div>

      {!expanded && !!enabledItems.length && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {enabledItems.map((item) => (
            <li
              key={item.address}
              className="flex items-center gap-1 break-all"
            >
              <span
                className={
                  item.status === 'connected' && !item.paused
                    ? 'text-foreground'
                    : undefined
                }
              >
                {item.address}
              </span>
              <span className="text-[11px]">
                ({item.provider === 'gmail' ? 'Google' : 'Resend'}
                {item.paused
                  ? ' · 暂停'
                  : item.status !== 'connected'
                    ? ` · ${mailboxStatusMap[item.status][0]}`
                    : item.provider === 'gmail'
                      ? ` · ${item.sentToday}/${item.dailyLimit}`
                      : ''}
                )
              </span>
            </li>
          ))}
        </ul>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-md bg-status-info-bg px-2.5 py-1.5 text-xs text-status-info-fg"
        >
          {notice}
        </p>
      )}

      {(mailbox.error || mailbox.status === 'unconfigured') && !expanded && (
        <p role="status" className="text-xs text-muted-foreground">
          {mailbox.error ?? '请配置 Resend 或添加 Google 应用专用密码发件箱。'}
        </p>
      )}

      {mailbox.paused && !expanded && (
        <p className="text-xs text-muted-foreground">
          待发邮件已保留，恢复时会重新检查回复和退订。
        </p>
      )}

      {(formError || mutationError) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {formError || mutationError?.message}
        </p>
      )}

      {admin && panel?.kind === 'add' && (
        <form
          aria-label="添加 Google 发件邮箱"
          className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs"
          onSubmit={submitAdd}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">添加 Google / Workspace 发件邮箱</h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPanel(null)}
            >
              取消
            </Button>
          </div>
          <p className="text-muted-foreground">
            使用 Google 应用专用密码（SMTP 发信 + IMAP
            自动收回信）。获取方式：Google 账号 → 安全性 → 开启两步验证 →
            应用专用密码（16 位），并在 Gmail 设置中开启 IMAP。
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1">
              <span>Google 邮箱地址</span>
              <Input
                name="address"
                type="email"
                required
                placeholder="aria@magiclightai.com"
              />
            </label>
            <label className="grid gap-1">
              <span>发件人名称（选填）</span>
              <Input
                name="displayName"
                maxLength={80}
                placeholder="例如 Aria from MagicTattoo"
              />
            </label>
            <label className="grid gap-1">
              <span>16 位应用专用密码</span>
              <Input
                name="appPassword"
                type="password"
                required
                autoComplete="new-password"
                placeholder="xxxx xxxx xxxx xxxx"
              />
            </label>
            <label className="grid gap-1">
              <span>单箱每日发信上限</span>
              <Input
                name="dailyLimit"
                type="number"
                min={1}
                max={200}
                defaultValue={40}
                required
              />
            </label>
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={addGmail.isPending}>
              {addGmail.isPending ? '保存中…' : '保存并连接测试'}
            </Button>
          </div>
        </form>
      )}

      {admin && panel?.kind === 'edit' && (
        <form
          key={`edit-${panel.item.address}`}
          aria-label={`编辑发件邮箱 ${panel.item.address}`}
          className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs"
          onSubmit={(event) => submitEdit(panel.item.address, event)}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">编辑邮箱：{panel.item.address}</h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPanel(null)}
            >
              取消
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="grid gap-1">
              <span>发件人名称（选填）</span>
              <Input
                name="displayName"
                maxLength={80}
                defaultValue={panel.item.displayName}
              />
            </label>
            <label className="grid gap-1">
              <span>新应用专用密码（留空则不修改）</span>
              <Input
                name="appPassword"
                type="password"
                autoComplete="new-password"
                placeholder="留空保持原密码"
              />
            </label>
            <label className="grid gap-1">
              <span>单箱每日发信上限</span>
              <Input
                name="dailyLimit"
                type="number"
                min={1}
                max={200}
                defaultValue={panel.item.dailyLimit}
                required
              />
            </label>
          </div>
          <Button type="submit" size="sm" disabled={updateGmail.isPending}>
            {updateGmail.isPending ? '保存中…' : '保存修改'}
          </Button>
        </form>
      )}

      {admin && panel?.kind === 'replace' && (
        <form
          key={`replace-${panel.item.address}`}
          aria-label={`替换发件邮箱 ${panel.item.address}`}
          className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs"
          onSubmit={(event) => submitReplace(panel.item.address, event)}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">
              替换邮箱：{panel.item.address} → 新邮箱
            </h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPanel(null)}
            >
              取消
            </Button>
          </div>
          <p className="text-muted-foreground">
            原邮箱将立即停用并清除旧密码（历史发信记录保留），新邮箱接入后自动开始校验与轮询发信。
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1">
              <span>新 Google 邮箱地址</span>
              <Input
                name="newAddress"
                type="email"
                required
                placeholder="new@magiclightai.com"
              />
            </label>
            <label className="grid gap-1">
              <span>新发件人名称（选填）</span>
              <Input
                name="displayName"
                maxLength={80}
                defaultValue={panel.item.displayName}
              />
            </label>
            <label className="grid gap-1">
              <span>新 16 位应用专用密码</span>
              <Input
                name="appPassword"
                type="password"
                required
                autoComplete="new-password"
                placeholder="xxxx xxxx xxxx xxxx"
              />
            </label>
            <label className="grid gap-1">
              <span>单箱每日发信上限</span>
              <Input
                name="dailyLimit"
                type="number"
                min={1}
                max={200}
                defaultValue={panel.item.dailyLimit}
                required
              />
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input name="migrateQueued" type="checkbox" defaultChecked />
            将原邮箱中尚未发出的首封排队邮件自动迁移到新邮箱（推荐）
          </label>
          <Button type="submit" size="sm" disabled={replaceGmail.isPending}>
            {replaceGmail.isPending ? '替换中…' : '确认替换邮箱'}
          </Button>
        </form>
      )}

      {admin && expanded && (
        <div className="overflow-x-auto rounded-md border">
          <Table className="min-w-[42rem]">
            <TableHeader>
              <TableRow className="bg-muted/60">
                <TableHead>发件邮箱</TableHead>
                <TableHead className="w-24">通道</TableHead>
                <TableHead className="w-28">状态</TableHead>
                <TableHead className="w-32">今日 / 排队</TableHead>
                <TableHead className="w-60">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!items.length && (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="text-center text-xs text-muted-foreground"
                  >
                    暂无发件箱，请点击上方「添加 Google 邮箱」或配置 Resend。
                  </TableCell>
                </TableRow>
              )}
              {items.map((item) => (
                <TableRow key={item.address}>
                  <TableCell className="whitespace-normal break-all">
                    <div className="font-medium text-foreground">
                      {item.address}
                    </div>
                    {item.displayName && (
                      <div className="text-xs text-muted-foreground">
                        发件人：{item.displayName}
                      </div>
                    )}
                    {item.replacedBy && (
                      <div className="text-xs text-muted-foreground">
                        已替换为 {item.replacedBy}
                      </div>
                    )}
                    {item.error && item.enabled && (
                      <div className="text-xs text-status-danger-fg">
                        {item.error}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={item.provider === 'gmail' ? 'info' : 'neutral'}
                    >
                      {item.provider === 'gmail' ? 'Google' : 'Resend'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {!item.enabled ? (
                        <Badge variant="neutral">已停用</Badge>
                      ) : (
                        <>
                          <Badge variant={mailboxStatusMap[item.status][1]}>
                            {mailboxStatusMap[item.status][0]}
                          </Badge>
                          {item.paused && <Badge variant="warning">暂停</Badge>}
                        </>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs tabular-nums">
                    <div>
                      今日 {item.sentToday} /{' '}
                      {item.provider === 'gmail'
                        ? item.dailyLimit
                        : `${item.dailyLimit}（共用）`}
                    </div>
                    <div className="text-muted-foreground">
                      排队 {item.queuedCount} 封
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {item.enabled && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={toggleSingle.isPending}
                          onClick={() =>
                            toggleSingle.mutate({
                              address: item.address,
                              paused: !item.paused,
                            })
                          }
                        >
                          {item.paused ? '恢复' : '暂停'}
                        </Button>
                      )}
                      {item.managedInDb && item.enabled && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFormError('');
                              setPanel({ kind: 'edit', item });
                            }}
                          >
                            编辑
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFormError('');
                              setPanel({ kind: 'replace', item });
                            }}
                          >
                            替换
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-muted-foreground hover:text-status-danger-fg"
                            disabled={removeGmail.isPending}
                            onClick={() => removeGmail.mutate(item.address)}
                          >
                            停用
                          </Button>
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
