import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FeedbackPage } from '@guangmo/contracts';
import { api, dateTime } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeading,
} from '@/components/page-state';

export default function FeedbackPage() {
  const [cursor, setCursor] = useState<string | null>(null);
  const [previewImageId, setPreviewImageId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ['feedback-list', cursor],
    queryFn: () =>
      api<FeedbackPage>(
        '/feedback' +
          (cursor ? '?' + new URLSearchParams({ cursor, limit: '30' }) : ''),
      ),
  });

  return (
    <>
      <PageHeading
        title="体验反馈管理"
        description="仅管理员可见，按时间倒序查看团队提交的文字与截图反馈。"
        action={
          cursor && (
            <Button variant="outline" size="sm" onClick={() => setCursor(null)}>
              返回最新
            </Button>
          )
        }
      />
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !query.data.items.length ? (
        <EmptyState
          title="暂无体验反馈"
          description="成员通过顶部“体验反馈”提交的文字和截图会显示在这里。"
        />
      ) : (
        <div className="space-y-3">
          {query.data.items.map((item) => (
            <article
              key={item.id}
              className="space-y-3 rounded-lg border bg-card p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {item.authorName}
                  </span>
                  <span>{item.authorEmail}</span>
                  {item.page && <Badge variant="neutral">{item.page}</Badge>}
                </div>
                <span className="tabular-nums">{dateTime(item.createdAt)}</span>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">
                {item.text}
              </p>
              {item.images.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {item.images.map((img) => (
                    <button
                      key={img.id}
                      type="button"
                      className="overflow-hidden rounded-md border bg-muted/30 transition-opacity hover:opacity-85"
                      onClick={() => setPreviewImageId(img.id)}
                    >
                      <img
                        src={`/api/feedback/images/${img.id}`}
                        alt="反馈截图"
                        className="h-24 w-32 object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </article>
          ))}
          {query.data.nextCursor && (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCursor(query.data.nextCursor)}
              >
                加载更早反馈
              </Button>
            </div>
          )}
        </div>
      )}
      <Dialog
        open={Boolean(previewImageId)}
        onOpenChange={(open) => {
          if (!open) setPreviewImageId(null);
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>反馈截图原图</DialogTitle>
          </DialogHeader>
          {previewImageId && (
            <img
              src={`/api/feedback/images/${previewImageId}`}
              alt="反馈截图原图"
              className="max-h-[75vh] w-full rounded-md object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
