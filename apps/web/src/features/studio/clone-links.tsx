import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Film, History, Send } from 'lucide-react';
import type {
  StudioCloneRun,
  StudioVideo,
  SelectCloneRevisionInput,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog';
import { api, dateTime, post } from '@/lib/api';
import { VideoComparison } from './video-comparison';

export function CloneLinks({
  run,
  writable,
  dirty = false,
}: {
  run: StudioCloneRun;
  writable: boolean;
  dirty?: boolean;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  const detail = useQuery({
    queryKey: ['studio-video', run.videoId],
    queryFn: () => api<StudioVideo>(`/studio/videos/${run.videoId}`),
    enabled: open && Boolean(run.videoId),
    staleTime: 0,
  });
  const video = detail.data?.product === run.product ? detail.data : undefined;
  const versions =
    video?.revisions.filter(
      (revision) => revision.renderStatus === 'ready' && revision.mediaUrl,
    ) ?? [];
  const active =
    versions.find((revision) => revision.id === selected) ??
    versions.find((revision) => revision.id === video?.currentRevisionId) ??
    versions[0];
  const select = useMutation({
    mutationFn: (input: SelectCloneRevisionInput) =>
      post<StudioCloneRun>(`/studio/clones/${run.id}/select-revision`, input),
    onSuccess: async (saved) => {
      setOpen(false);
      toast.success('已选为当前成片，可前往发布中心确认发布');
      await client.cancelQueries({ queryKey: ['studio-clone-detail', run.id] });
      client.setQueryData(['studio-clone-detail', run.id], saved);
      for (const queryKey of [
        ['studio-clones', run.product],
        ['studio-video', run.videoId],
        ['studio-videos', run.product],
      ])
        void client.invalidateQueries({ queryKey });
    },
    onError: () => void detail.refetch(),
  });
  const params = new URLSearchParams({ product: run.product });
  if (run.videoId) params.set('video', run.videoId);
  return (
    <>
      {run.videoId ? (
        <>
          <Dialog
            open={open}
            onOpenChange={(next) => {
              if (select.isPending) return;
              setSelected('');
              select.reset();
              setOpen(next);
            }}
          >
            <DialogTrigger asChild>
              <Button size="sm" variant="outline">
                <History />
                历史成片
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-4xl">
              <DialogHeader>
                <DialogTitle>历史成片</DialogTitle>
                <DialogDescription>
                  切换版本仅供预览。
                  {writable &&
                    '选用后会同步更新复刻预览和视频库，不会自动发布。'}
                </DialogDescription>
              </DialogHeader>
              {detail.isPending ? (
                <p>正在加载版本…</p>
              ) : detail.error ? (
                <p role="alert">
                  {detail.error.message}{' '}
                  <Button
                    variant="outline"
                    onClick={() => void detail.refetch()}
                  >
                    重试
                  </Button>
                </p>
              ) : active?.mediaUrl ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    {versions.map((revision) => (
                      <Button
                        key={revision.id}
                        size="sm"
                        aria-pressed={active.id === revision.id}
                        variant={
                          active.id === revision.id ? 'default' : 'outline'
                        }
                        disabled={select.isPending}
                        onClick={() => {
                          select.reset();
                          setSelected(revision.id);
                        }}
                      >
                        v{revision.version}
                        {video?.currentRevisionId === revision.id
                          ? ' · 当前'
                          : ''}
                      </Button>
                    ))}
                    <span className="text-xs text-muted-foreground">
                      {dateTime(active.createdAt)}
                    </span>
                    <Button size="sm" variant="link" asChild>
                      <a
                        href={active.mediaUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        打开 v{active.version} 原文件
                      </a>
                    </Button>
                    {writable &&
                      video?.currentRevisionId &&
                      active.id !== video.currentRevisionId && (
                        <Button
                          size="sm"
                          disabled={
                            dirty ||
                            detail.isFetching ||
                            select.isPending ||
                            run.generationStatus === 'queued'
                          }
                          onClick={() => {
                            if (
                              video.currentRevisionId &&
                              window.confirm(
                                `将 v${active.version} 设为当前成片？其他版本会保留，不会自动发布。`,
                              )
                            )
                              select.mutate({
                                revisionId: active.id,
                                currentRevisionId: video.currentRevisionId,
                                revision: video.revision,
                              });
                          }}
                        >
                          {select.isPending ? '选用中…' : '选用此版本'}
                        </Button>
                      )}
                  </div>
                  {dirty && (
                    <p className="text-xs text-status-warning-fg">
                      请先保存当前脚本修改，再选用历史成片。
                    </p>
                  )}
                  {select.error && (
                    <p role="alert" className="text-xs text-status-danger-fg">
                      {select.error.message}
                    </p>
                  )}
                  <VideoComparison
                    key={active.id}
                    source={run.sourceVideoUrl}
                    output={active.mediaUrl}
                  />
                </>
              ) : (
                <p>暂无可播放的历史成片。</p>
              )}
            </DialogContent>
          </Dialog>
          <Button size="sm" variant="outline" asChild>
            <Link to={`/studio/videos?${params}&status=all`}>
              <Film />
              去视频库选用
            </Link>
          </Button>
        </>
      ) : (
        <span className="text-xs text-muted-foreground">
          尚未关联视频库，暂无历史成片。
        </span>
      )}
      {writable && (
        <Button size="sm" asChild>
          <Link to={`/studio/publishing?${params}`}>
            <Send />
            去发布中心
          </Link>
        </Button>
      )}
    </>
  );
}
