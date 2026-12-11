import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  KeyRound,
  Link2,
  RefreshCw,
  ShieldAlert,
  Unlink,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  MagicLightConnectionStatus,
  MagicLightRegion,
} from '@guangmo/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, dateTime, post } from '@/lib/api';

export function MagicLightConnectionBar({
  status,
  admin,
  onChanged,
}: {
  status?: MagicLightConnectionStatus;
  admin: boolean;
  onChanged?: () => void;
}) {
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [baseUrl, setBaseUrl] = useState(
    status?.baseUrl || 'https://magiclight.ai',
  );
  const [region, setRegion] = useState<MagicLightRegion>(
    status?.region ?? 'en',
  );
  const [refreshToken, setRefreshToken] = useState('');

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ['studio-magiclight'] });
    void client.invalidateQueries({ queryKey: ['studio-summary'] });
    onChanged?.();
  };

  const save = useMutation({
    mutationFn: () =>
      post<MagicLightConnectionStatus>('/studio/magiclight', {
        baseUrl: baseUrl.trim(),
        region,
        refreshToken: refreshToken.trim(),
      }),
    onSuccess: (result) => {
      setRefreshToken('');
      setEditing(false);
      toast.success(
        `已连接 MagicLight 专属账号${result.accountName ? `（${result.accountName}）` : ''}`,
      );
      invalidate();
    },
  });

  const test = useMutation({
    mutationFn: () =>
      post<MagicLightConnectionStatus>('/studio/magiclight/test', {}),
    onSuccess: (result) => {
      toast.success(
        `连接正常${result.creditBalance != null ? ` · 剩余积分 ${result.creditBalance}` : ''}`,
      );
      invalidate();
    },
  });

  const disconnect = useMutation({
    mutationFn: () => api('/studio/magiclight', { method: 'DELETE' }),
    onSuccess: () => {
      setEditing(false);
      toast.success('已断开 MagicLight 专属账号');
      invalidate();
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!baseUrl.trim() || !refreshToken.trim()) return;
    save.mutate();
  }

  const connected = status?.status === 'connected';
  const failed = status?.status === 'failed';

  return (
    <section
      aria-label="MagicLight 专属账号连接状态"
      className="rounded-lg border bg-card p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <Link2 className="h-3.5 w-3.5 text-primary" />
            MagicLight 视频引擎
          </span>
          {connected ? (
            <Badge variant="success">
              <CheckCircle2 className="mr-0.5 h-3 w-3" />
              已连接
            </Badge>
          ) : failed ? (
            <Badge variant="danger">
              <ShieldAlert className="mr-0.5 h-3 w-3" />
              授权异常
            </Badge>
          ) : (
            <Badge variant="warning">未配置专属账号</Badge>
          )}

          {status?.configured && (
            <>
              {status.accountName && (
                <span className="font-medium text-foreground">
                  {status.accountName}
                </span>
              )}
              {status.accountEmail && (
                <span className="text-muted-foreground">
                  {status.accountEmail}
                </span>
              )}
              <Badge variant={status.isVip ? 'success' : 'warning'}>
                {status.isVip ? 'VIP 会员' : '非会员（生片需 VIP）'}
              </Badge>
              {status.creditBalance != null && (
                <span className="rounded bg-muted/60 px-2 py-0.5 text-[11px] font-medium tabular-nums">
                  积分：{status.creditBalance.toLocaleString()}
                </span>
              )}
              <span className="text-muted-foreground">
                {status.region === 'cn' ? '国内站' : '国际站'} ·{' '}
                {status.baseUrl}
              </span>
              {status.checkedAt && (
                <span className="text-muted-foreground tabular-nums">
                  检查于 {dateTime(status.checkedAt)}
                </span>
              )}
            </>
          )}

          {!status?.configured && (
            <span className="text-muted-foreground">
              绑定 MagicLight 专属账号后，即可在中台直接拆解爆款视频并生成成片。
            </span>
          )}
        </div>

        {admin && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {status?.configured && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={test.isPending}
                onClick={() => test.mutate()}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${test.isPending ? 'animate-spin' : ''}`}
                />
                刷新状态
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant={connected ? 'outline' : 'default'}
              onClick={() => {
                if (!editing && status?.baseUrl) {
                  setBaseUrl(status.baseUrl);
                  setRegion(status.region);
                }
                setEditing((open) => !open);
              }}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {editing
                ? '收起配置'
                : status?.configured
                  ? '更新 / 更换账号'
                  : '配置专属账号'}
            </Button>
          </div>
        )}
      </div>

      {status?.error && (
        <p
          role="alert"
          className="mt-2 rounded-md bg-status-danger-bg px-2.5 py-1.5 text-xs text-status-danger-fg"
        >
          {status.error}
        </p>
      )}

      {(save.error || test.error || disconnect.error) && (
        <p
          role="alert"
          className="mt-2 rounded-md bg-status-danger-bg px-2.5 py-1.5 text-xs text-status-danger-fg"
        >
          {save.error?.message ||
            test.error?.message ||
            disconnect.error?.message}
        </p>
      )}

      {admin && editing && (
        <form
          onSubmit={handleSubmit}
          className="mt-3 space-y-2.5 border-t pt-3"
        >
          <p className="rounded-md bg-muted/40 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
            获取方式：用专属账号登录 MagicLight 网页版 → 打开浏览器开发者工具 →{' '}
            <strong className="text-foreground">
              Application → Cookies（或 Local Storage）
            </strong>{' '}
            → 复制名为 <code className="font-mono">refreshToken</code> 的值。
            凭据将使用 AES-256-GCM 加密存库，后台自动刷新并轮换新 Token。
          </p>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <label className="grid gap-1 text-xs sm:col-span-2">
              <span className="font-medium">MagicLight API 地址</span>
              <Input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://magiclight.ai"
                required
                className="h-8 text-xs"
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="font-medium">站点区域</span>
              <select
                value={region}
                onChange={(event) => {
                  const next = event.target.value as MagicLightRegion;
                  setRegion(next);
                  if (baseUrl === 'https://magiclight.ai' && next === 'cn') {
                    setBaseUrl('https://aibrm.com');
                  } else if (baseUrl === 'https://aibrm.com' && next === 'en') {
                    setBaseUrl('https://magiclight.ai');
                  }
                }}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs"
              >
                <option value="en">国际站（magiclight.ai）</option>
                <option value="cn">国内站（aibrm.com）</option>
              </select>
            </label>
          </div>

          <label className="grid gap-1 text-xs">
            <span className="font-medium">专属账号 refreshToken</span>
            <Textarea
              value={refreshToken}
              onChange={(event) => setRefreshToken(event.target.value)}
              placeholder="粘贴浏览器中的 refreshToken…"
              required
              className="min-h-[68px] font-mono text-xs"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {status?.configured && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-status-danger-fg hover:text-status-danger-fg"
                  disabled={disconnect.isPending}
                  onClick={() => disconnect.mutate()}
                >
                  <Unlink className="h-3.5 w-3.5" />
                  断开当前账号
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setEditing(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={save.isPending || !refreshToken.trim()}
              >
                {save.isPending ? '正在验证并加密保存…' : '保存并测试连接'}
              </Button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
