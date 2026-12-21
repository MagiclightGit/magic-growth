import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  publicVideoLink,
  type ImportedClip,
  type TikTokTask,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { api, post } from '@/lib/api';

export function TikTokImport({
  product,
  onSelect,
  disabled,
  maxSeconds = 60,
}: {
  product: string;
  onSelect: (clip: ImportedClip | undefined) => void;
  disabled?: boolean;
  maxSeconds?: number;
}) {
  const [link, setLink] = useState('');
  const [start, setStart] = useState('0');
  const [seconds, setSeconds] = useState('');
  const [id, setId] = useState('');
  const client = useQueryClient();
  const queryKey = ['studio-tiktok', product];
  const path = `/studio/tiktok-imports?product=${encodeURIComponent(product)}`;
  const recent = useQuery({
    queryKey,
    queryFn: () => api<TikTokTask[]>(path),
    enabled: !disabled,
    refetchInterval: (q) =>
      q.state.data?.some((t) => t.status === 'queued' || t.status === 'running')
        ? 4000
        : false,
  });
  const selected = useQuery({
    queryKey: [...queryKey, id],
    enabled: !!id,
    retry: 1,
    queryFn: async () => {
      const [task] = await api<TikTokTask[]>(`${path}&id=${id}`);
      if (!task) throw new Error('未找到导入任务');
      return task;
    },
    refetchInterval: (q) =>
      q.state.data?.status === 'ready' || q.state.data?.status === 'failed'
        ? false
        : 2500,
  });
  const applied = useRef('');
  const job = selected.data;
  const submit = useMutation({
    mutationFn: () =>
      post<{ id: string }>('/studio/tiktok-imports', {
        product,
        link,
        start: Number(start),
        seconds: Number(seconds || maxSeconds),
      }),
    onSuccess: async ({ id }) => {
      await client.invalidateQueries({ queryKey });
      client.removeQueries({ queryKey: [...queryKey, id], exact: true });
      setId(id);
    },
  });
  useEffect(() => {
    if (!id || !job || job.id !== id || job.product !== product) return;
    if (job.status === 'ready' && job.clip && applied.current !== id) {
      applied.current = id;
      onSelect(job.clip);
      toast.success('已选用原片');
    }
  }, [job, id, onSelect, product]);
  const busy =
    submit.isPending ||
    !!(
      id &&
      !selected.error &&
      job?.status !== 'failed' &&
      job?.status !== 'ready'
    );
  const valid =
    publicVideoLink(link) &&
    /^\d+$/.test(start) &&
    Number(start) < 300 &&
    (!seconds ||
      (/^\d+$/.test(seconds) && Number(seconds) > 0 && Number(seconds) <= 60));
  const error = submit.error?.message || selected.error?.message || job?.error;
  function run() {
    if (!busy && valid) {
      applied.current = '';
      onSelect(undefined);
      setId('');
      submit.mutate();
    }
  }
  return (
    <div
      className="min-w-0 space-y-2 rounded-md border bg-card p-3 text-xs"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          run();
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="flex items-center gap-1 font-medium">
          <Link2 className="size-4 text-primary" />
          多平台视频链接导入
        </span>
        <span className="text-muted-foreground">不消耗生成积分</span>
      </div>
      <fieldset disabled={disabled || busy} className="min-w-0 space-y-2">
        <div className="flex flex-wrap gap-2">
          <Input
            id="tiktok-link"
            aria-label="公开视频链接"
            className="h-8 min-w-0 flex-[1_1_150px] text-xs"
            placeholder="粘贴单条公开视频的 HTTPS 链接"
            value={link}
            maxLength={2048}
            onChange={(e) => {
              setLink(e.target.value);
              setId('');
              submit.reset();
            }}
          />
          <Button type="button" disabled={!valid} onClick={run}>
            {busy && <Loader2 className="animate-spin" />}
            {busy ? '导入中' : error ? '重新导入' : '导入视频'}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <label className="flex items-center gap-1">
            起点（秒）
            <Input
              className="h-7 w-14 text-xs"
              inputMode="numeric"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-1">
            最长（秒）
            <Input
              className="h-7 w-14 text-xs"
              inputMode="numeric"
              placeholder={String(maxSeconds)}
              value={seconds}
              onChange={(e) => setSeconds(e.target.value)}
            />
          </label>
        </div>
      </fieldset>
      <p className="leading-5 text-muted-foreground">
        可尝试
        TikTok、Instagram、YouTube、Facebook、X、Pinterest、抖音、小红书、B
        站等。仅导入自有或获授权的公开单视频，最多截取 {seconds || maxSeconds}{' '}
        秒。平台限制下载时请改用本地上传。
      </p>
      <div aria-live="polite">
        {link && !valid ? (
          <p className="text-destructive">
            {!publicVideoLink(link)
              ? '请使用单条视频的 HTTPS 链接，Instagram 请使用 Reel 或单视频帖原链接'
              : '起点为 0–299 秒，时长为 1–60 秒，请填写整数'}
          </p>
        ) : error ? (
          <p className="text-destructive">{error}</p>
        ) : busy ? (
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant="info">
              {job?.status === 'running' ? '下载并转码中' : '排队中'}
            </Badge>
            可稍后从最近导入选用
            <Button
              size="xs"
              type="button"
              variant="link"
              disabled={submit.isPending}
              onClick={() => setId('')}
            >
              后台继续
            </Button>
          </div>
        ) : null}
      </div>
      {!!recent.data?.length && (
        <details>
          <summary className="cursor-pointer text-primary">
            当前产品 · 最近导入（{recent.data.length}）
          </summary>
          {recent.data.map((t) => (
            <div
              key={t.id}
              className="mt-2 flex items-center gap-2 border-t pt-2"
            >
              <a
                className="min-w-0 flex-1 truncate"
                href={t.link}
                target="_blank"
                rel="noreferrer"
                title={t.link}
              >
                {new URL(t.link).hostname.replace(/^www\./, '')} ·{' '}
                {new URL(t.link).pathname.slice(1)}
                {new URL(t.link).searchParams.get('v')}
              </a>
              <span>
                {t.start}s 起 · {t.clip?.duration ?? t.seconds}s
              </span>
              {t.clip ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy || disabled}
                  onClick={() => {
                    setId('');
                    submit.reset();
                    onSelect(t.clip!);
                    toast.success('已选用原片');
                  }}
                >
                  选用
                </Button>
              ) : t.status === 'failed' ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  title={t.error ?? ''}
                  disabled={busy || disabled}
                  onClick={() => {
                    setLink(t.link);
                    setStart(String(t.start));
                    setSeconds(String(t.seconds));
                    setId(t.id);
                  }}
                >
                  失败 · 查看
                </Button>
              ) : (
                <Badge variant="info">处理中</Badge>
              )}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
