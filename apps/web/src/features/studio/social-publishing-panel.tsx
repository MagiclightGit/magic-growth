import { useState } from 'react';
import { CirclePlay } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, post, dateTime } from '@/lib/api';
import { ProductName } from '@/features/products/product-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import {
  socialLabels,
  socialPlatform,
  type SocialJob,
  type StudioVideo,
  type SocialSlot,
} from '@guangmo/contracts';
const states: Record<string, string> = {
  queued: '待执行',
  uploading: '上传中',
  pending: '等待平台',
  unknown: '待核实',
  posted: '已发布',
  failed: '失败',
  cancelled: '已取消',
};
function PostPreview({ job }: { job: SocialJob }) {
  const [brokenCover, setBrokenCover] = useState(false);
  const [brokenVideo, setBrokenVideo] = useState(false);
  const cover = brokenCover ? undefined : (job.coverUrl ?? undefined);
  const account = `${socialLabels[job.platform]} · ${job.name}`;
  return (
    <Dialog onOpenChange={() => setBrokenVideo(false)}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="relative grid h-16 w-12 shrink-0 place-items-center overflow-hidden rounded bg-muted">
            {cover && (
              <img
                loading="lazy"
                alt=""
                src={cover}
                onError={() => setBrokenCover(true)}
                className="absolute inset-0 size-full object-cover"
              />
            )}
            <CirclePlay className="relative size-6 rounded-full bg-black/60 text-white" />
          </span>
          <span className="min-w-0">
            <span className="block truncate">{account}</span>
            <span className="line-clamp-2 text-primary">
              {job.title || '预览帖子'}
            </span>
            <span className="block text-xs text-muted-foreground">
              {dateTime(job.scheduledAt)}
            </span>
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto p-4 sm:max-w-2xl sm:p-6">
        <DialogTitle>帖子预览 · 版本 {job.version}</DialogTitle>
        <DialogDescription className="break-all">
          {account} · {states[job.status]} · 计划时间{' '}
          {dateTime(job.scheduledAt)}
        </DialogDescription>
        {job.mediaUrl && !brokenVideo ? (
          <video
            controls
            playsInline
            preload="metadata"
            poster={cover}
            src={job.mediaUrl}
            onError={() => setBrokenVideo(true)}
            className="max-h-[48dvh] w-full rounded bg-black"
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            视频暂时无法播放，请检查素材是否可用。
          </p>
        )}
        {job.platform === 'YOUTUBE' && (
          <h3 className="break-all font-medium">{job.title}</h3>
        )}
        <p className="whitespace-pre-wrap break-words text-sm">
          {job.caption || '未填写文案'}
        </p>
        {job.error && (
          <p className="break-words text-sm text-destructive">{job.error}</p>
        )}
        {job.url && (
          <a
            className="text-sm text-primary"
            href={job.url}
            target="_blank"
            rel="noreferrer"
          >
            查看原帖
          </a>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SocialPublishingPanel({
  product,
  video,
  writable,
  view,
  onQueued,
  coverUrl,
  busy,
}: {
  product: string;
  video?: StudioVideo;
  writable: boolean;
  onQueued?: () => void;
  coverUrl?: string | null;
  busy?: boolean;
  view?: 'accounts' | 'queue' | 'history' | 'failed';
}) {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [schedule, setSchedule] = useState(false);
  const accounts = useQuery({
    enabled: !view || view === 'accounts',
    queryKey: ['social-accounts', product],
    refetchInterval: ({ state }) =>
      state.data?.configured && state.data.slots.some((slot) => slot.pending)
        ? 30000
        : false,
    queryFn: () =>
      api<{ configured: boolean; slots: SocialSlot[] }>(
        `/studio/social/accounts?product=${product}`,
      ),
  });
  const jobs = useQuery({
    enabled: view !== 'accounts' && !onQueued,
    queryKey: ['social-jobs', product, view],
    queryFn: () =>
      api<SocialJob[]>(
        `/studio/social/jobs?product=${product}${view ? `&view=${view}` : ''}`,
      ),
    refetchInterval: 15000,
  });
  const records = jobs.data?.filter((j) => !video || j.videoId === video.id);
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) =>
      post<{ url?: string }>(`/studio/${path}`, { product, ...body }),
    onSuccess: (result, { path }) => {
      if (path === 'social/connect' && result.url) {
        window.location.assign(result.url);
        return;
      }
      setSelected([]);
      toast.success(
        path.includes('social-publish') || path === 'social/retry'
          ? '已加入发布队列'
          : '操作完成',
      );
      void client.invalidateQueries({ queryKey: ['social-jobs', product] });
      if (!view || view === 'accounts') void accounts.refetch();
      if (path.includes('social-publish')) onQueued?.();
    },
    onError: (e) => toast.error(e.message),
  });
  const locked =
    busy ||
    !writable ||
    action.isPending ||
    !accounts.data?.configured ||
    accounts.isError;
  const valid =
    video?.currentRevision?.mediaUrl?.startsWith('https://') &&
    video.productionState === 'ready' &&
    !video.factStale &&
    video.editorialStatus !== 'rejected' &&
    video.qcReport?.passed !== false;
  const targets = (accounts.data?.slots ?? [])
    .flatMap((slot) => (slot.linked && !slot.blocked ? [slot.linked] : []))
    .filter((a) => selected.includes(a.account))
    .map(({ platform, account }) => ({ platform, account }));
  const has = (platform: string) =>
    targets.some((t) => t.platform === platform);
  const captionTargets = targets.filter(
    (target, index) =>
      target.platform !== 'YOUTUBE' &&
      targets.findIndex((other) => other.platform === target.platform) ===
        index,
  );
  const field = 'h-8 max-w-full rounded-md border bg-background px-2 text-xs';
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-card p-3 text-xs">
      {(!view || view === 'accounts') && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">
              <ProductName id={product} /> · {video ? '自动发布' : '平台账号'}
            </h3>
            <Button
              size="sm"
              variant="outline"
              disabled={accounts.isFetching}
              onClick={() => void accounts.refetch()}
            >
              刷新账号
            </Button>
          </div>
          {accounts.isLoading ? (
            '正在检查账号…'
          ) : accounts.error ? (
            <p className="text-destructive">{accounts.error.message}</p>
          ) : !accounts.data?.configured ? (
            <Badge variant="warning">
              尚未配置 Bundle Social，暂不能连接或发布
            </Badge>
          ) : null}
          <div className="divide-y">
            {accounts.data?.slots.map(
              ({ id, platform, linked, blocked, pending, assigned }) => {
                const manage = writable && !video;
                const disabled =
                  action.isPending ||
                  accounts.isError ||
                  pending ||
                  !!linked ||
                  (assigned && !accounts.data.configured);
                return (
                  <div
                    key={id}
                    className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-1"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {manage && !linked ? (
                        <select
                          aria-label="选择社媒平台"
                          className={field}
                          disabled={disabled}
                          value={platform ?? ''}
                          onChange={(event) =>
                            action.mutate({
                              path: 'social/slots',
                              body: {
                                change: {
                                  kind: 'select',
                                  id,
                                  previous: platform,
                                  platform: event.target.value,
                                },
                              },
                            })
                          }
                        >
                          <option disabled value="">
                            选择平台
                          </option>
                          {socialPlatform.options.map((option) => (
                            <option key={option} value={option}>
                              {socialLabels[option]}
                            </option>
                          ))}
                          <option disabled>X（待开放）</option>
                        </select>
                      ) : (
                        <label className="flex min-w-0 items-center gap-2 break-all">
                          {video && (
                            <input
                              type="checkbox"
                              disabled={locked || !valid || blocked || !linked}
                              checked={
                                !!linked &&
                                !blocked &&
                                selected.includes(linked.account)
                              }
                              onChange={(event) => {
                                if (linked)
                                  setSelected(
                                    event.target.checked
                                      ? [...selected, linked.account]
                                      : selected.filter(
                                          (key) => key !== linked.account,
                                        ),
                                  );
                              }}
                            />
                          )}
                          {platform ? socialLabels[platform] : '未选择平台'}{' '}
                          {linked?.name}
                        </label>
                      )}
                      {blocked ? (
                        <Badge variant="danger">
                          账号重复或无法核验，请解绑
                        </Badge>
                      ) : linked ? (
                        <Badge variant="success">已连接</Badge>
                      ) : pending && manage ? (
                        <span className="text-muted-foreground">
                          未连接，可重试。上次授权链接过期后可删除或换平台。
                        </span>
                      ) : (
                        !manage && <Badge variant="neutral">未连接</Badge>
                      )}
                    </div>
                    {manage && (
                      <div className="ml-auto flex gap-2">
                        {!linked && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            disabled={disabled}
                            onClick={() => {
                              if (window.confirm('确认删除此账号行？'))
                                action.mutate({
                                  path: 'social/slots',
                                  body: {
                                    change: {
                                      kind: 'remove',
                                      id,
                                      previous: platform,
                                    },
                                  },
                                });
                            }}
                          >
                            删除
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={locked || !platform}
                          onClick={() => {
                            if (
                              linked &&
                              !window.confirm(`确认解绑 ${linked.name}？`)
                            )
                              return;
                            action.mutate({
                              path: linked
                                ? 'social/disconnect'
                                : 'social/connect',
                              body: linked
                                ? { platform, account: linked.account }
                                : { platform, id },
                            });
                          }}
                        >
                          {linked ? '解绑' : pending ? '重新连接' : '连接账号'}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              },
            )}
          </div>
          {accounts.data && !accounts.data.slots.length && (
            <p className="text-muted-foreground">
              暂无账号，请在平台账号中添加。
            </p>
          )}
          {!video && writable && (
            <Button
              size="sm"
              variant="outline"
              disabled={!accounts.data || accounts.isError || action.isPending}
              onClick={() =>
                action.mutate({
                  path: 'social/slots',
                  body: { change: { kind: 'add' } },
                })
              }
            >
              ＋ 添加
            </Button>
          )}
        </>
      )}
      {video &&
        (!valid || !writable ? (
          <p className="text-muted-foreground">
            仅有权限的成员可发布当前产品的最新有效成片。
          </p>
        ) : (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const time = String(f.get('when') || '');
              if (has('YOUTUBE') && !String(f.get('title') ?? '').trim())
                return toast.error('请填写 YouTube 标题');
              if (!String(f.get('caption') ?? '').trim()) {
                const missing = captionTargets.filter(
                  (t) => !String(f.get(t.platform) ?? '').trim(),
                );
                if (missing.length)
                  return toast.error(
                    `请填写通用文案或 ${missing.map((t) => socialLabels[t.platform]).join('、')} 文案`,
                  );
              }
              action.mutate({
                path: `videos/${video.id}/social-publish`,
                body: {
                  videoId: video.id,
                  revisionId: video.currentRevisionId,
                  targets,
                  title: f.get('title') ?? undefined,
                  caption: f.get('caption'),
                  captions: Object.fromEntries(
                    targets.map(({ platform }) => [
                      platform,
                      f.get(platform) ?? '',
                    ]),
                  ),
                  coverUrl:
                    (coverUrl === undefined
                      ? video.currentRevision?.coverUrl
                      : coverUrl) || undefined,
                  scheduledAt: time ? new Date(time).toISOString() : null,
                  synthetic: f.has('synthetic'),
                  youtubePrivacy: f.get('privacy') ?? 'PRIVATE',
                  youtubeType: f.get('format') ?? 'SHORT',
                  tiktokPrivacy: f.get('tiktok'),
                },
              });
            }}
          >
            <label className="block space-y-1">
              通用文案和 #话题
              <Textarea
                name="caption"
                maxLength={2000}
                placeholder="填写发布文案，可直接粘贴多行内容和 #话题"
              />
            </label>
            {captionTargets.length > 0 && (
              <details>
                <summary className="cursor-pointer py-1 text-primary">
                  按平台设置文案和 #话题
                </summary>
                {captionTargets.map(({ platform }) => (
                  <label key={platform} className="block space-y-1 py-1">
                    {socialLabels[platform]}
                    <Textarea
                      name={platform}
                      maxLength={2000}
                      placeholder="留空使用通用文案"
                    />
                  </label>
                ))}
              </details>
            )}
            {has('YOUTUBE') && (
              <>
                <label className="block space-y-1">
                  YouTube 标题（必填）
                  <Input
                    name="title"
                    placeholder="请输入 YouTube 视频标题"
                    required
                    maxLength={100}
                  />
                </label>
                <label className="block space-y-1">
                  YouTube 描述（可选）
                  <Textarea
                    name="YOUTUBE"
                    maxLength={2000}
                    placeholder="留空使用通用文案"
                  />
                </label>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              {has('YOUTUBE') && (
                <>
                  <select
                    className={field}
                    name="format"
                    aria-label="YouTube 格式"
                  >
                    <option value="SHORT">YouTube Shorts</option>
                    <option value="VIDEO">普通视频</option>
                  </select>
                  <select
                    className={field}
                    name="privacy"
                    aria-label="YouTube 可见范围"
                  >
                    <option value="PRIVATE">YouTube 私享</option>
                    <option value="PUBLIC">公开</option>
                    <option value="UNLISTED">不公开列出</option>
                  </select>
                </>
              )}
              {has('TIKTOK') && (
                <select
                  className={field}
                  name="tiktok"
                  required
                  aria-label="TikTok 可见范围"
                >
                  <option value="">选择 TikTok 可见范围</option>
                  <option value="SELF_ONLY">仅自己</option>
                  <option value="PUBLIC_TO_EVERYONE">公开</option>
                  <option value="MUTUAL_FOLLOW_FRIENDS">互关好友</option>
                  <option value="FOLLOWER_OF_CREATOR">粉丝</option>
                </select>
              )}
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                name="synthetic"
                defaultChecked={video.origin !== 'manual'}
              />
              标注 AI 生成内容
            </label>
            <p className="text-muted-foreground">
              Instagram、Facebook 以 Reels
              发布。提交后无需审核，按所选时间自动执行。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className={field}
                aria-label="发布方式"
                onChange={(e) => setSchedule(e.target.value === 'later')}
              >
                <option value="now">立即发布</option>
                <option value="later">定时发布</option>
              </select>
              {schedule && (
                <label>
                  本地时间
                  <Input type="datetime-local" name="when" required />
                </label>
              )}
              <Button size="sm" disabled={locked || !targets.length}>
                {schedule ? '确认排期' : '确认发布'}（{targets.length}）
              </Button>
            </div>
          </form>
        ))}
      {!onQueued && view !== 'accounts' && (
        <>
          <h3
            className={view ? 'font-semibold' : 'border-t pt-3 font-semibold'}
          >
            {view === 'queue'
              ? '发布队列 · 按计划时间排序'
              : view === 'failed'
                ? '失败记录 · 最近 100 条'
                : view === 'history'
                  ? '发布记录 · 最近 100 条'
                  : '发布记录'}
          </h3>
          {jobs.error ? (
            jobs.error.message
          ) : !records?.length ? (
            jobs.isLoading ? (
              '加载中…'
            ) : view === 'failed' ? (
              '暂无失败记录'
            ) : view === 'history' ? (
              '暂无发布记录'
            ) : (
              '暂无发布任务'
            )
          ) : (
            <Table>
              <TableBody>
                {records.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell className="w-full max-w-44 whitespace-normal break-all">
                      <PostPreview job={j} />
                      {j.error && <p className="text-destructive">{j.error}</p>}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          j.status === 'posted'
                            ? 'success'
                            : j.status === 'failed'
                              ? 'danger'
                              : j.status === 'unknown'
                                ? 'warning'
                                : 'info'
                        }
                      >
                        {states[j.status]}
                      </Badge>
                      {j.url && (
                        <a
                          className="ml-2 text-primary"
                          href={j.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          原帖
                        </a>
                      )}
                      {writable &&
                        view === 'failed' &&
                        j.status === 'failed' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="ml-2"
                            disabled={action.isPending}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `立即按原设置向 ${socialLabels[j.platform]} · ${j.name} 重试发布《${j.title}》？`,
                                )
                              )
                                action.mutate({
                                  path: 'social/retry',
                                  body: { id: j.id },
                                });
                            }}
                          >
                            重试
                          </Button>
                        )}
                      {writable && j.status === 'queued' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={action.isPending}
                          onClick={() =>
                            action.mutate({
                              path: 'social/cancel',
                              body: { id: j.id },
                            })
                          }
                        >
                          取消
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </section>
  );
}
