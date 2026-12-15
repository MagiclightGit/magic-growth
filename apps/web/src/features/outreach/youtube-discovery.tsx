import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  formatCountryLabel,
  type Creator,
  type YouTubeCandidate,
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
import { api, dateTime, post } from '@/lib/api';

export function YouTubeDiscovery({
  base,
  onSaved,
}: {
  base: string;
  onSaved: () => void;
}) {
  const title = useId();
  const input = useId();
  const [saved, setSaved] = useState<Record<string, string>>({});
  const endpoint = base + '/youtube';
  const search = useMutation({
    mutationFn: (query: string) =>
      api<YouTubeCandidate[]>(`${endpoint}?q=${encodeURIComponent(query)}`),
    onSuccess: () => setSaved({}),
  });
  const save = useMutation({
    mutationFn: (token: string) =>
      post<{ creator: Creator; duplicate: boolean }>(endpoint, { token }),
    onSuccess: ({ duplicate }, token) => {
      setSaved((previous) => ({
        ...previous,
        [token]: duplicate ? '已在资源库' : '已入库',
      }));
      onSaved();
    },
  });

  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border bg-card p-3"
      aria-labelledby={title}
    >
      <h3 id={title} className="text-sm font-semibold">
        YouTube 创作者发现
      </h3>
      <search>
        <form
          aria-labelledby={title}
          action={`/api${endpoint}`}
          method="get"
          onSubmit={(event) => {
            event.preventDefault();
            if (search.isPending || save.isPending) return;
            const keyword = new FormData(event.currentTarget)
              .get('q')
              ?.toString()
              .trim();
            if (!keyword) return;
            save.reset();
            search.mutate(keyword);
          }}
        >
          <label className="mb-1 block text-xs" htmlFor={input}>
            搜索关键词（必填）
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={input}
              name="q"
              type="search"
              required
              maxLength={160}
              enterKeyHint="search"
              className="w-full sm:max-w-sm"
            />
            <Button type="submit" disabled={search.isPending || save.isPending}>
              {search.isPending ? '搜索中…' : '搜索 YouTube'}
            </Button>
          </div>
        </form>
      </search>
      {search.error && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {search.error.message}
        </p>
      )}
      {save.error && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {save.error.message}
        </p>
      )}
      {search.data && (
        <p role="status" className="text-xs text-muted-foreground">
          {search.data.length
            ? `找到 ${search.data.length} 个频道`
            : '没有找到匹配的频道'}
          {Object.keys(saved).length > 0 &&
            `，已处理 ${Object.keys(saved).length} 个`}
        </p>
      )}
      {!!search.data?.length && (
        <Table className="min-w-[32rem] table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>频道</TableHead>
              <TableHead>匹配视频</TableHead>
              <TableHead className="w-24">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {search.data.map(
              ({ name, source, email, country, creatorType, token }) => (
                <TableRow key={source.channelId}>
                  <TableCell className="whitespace-normal break-words">
                    <a
                      className="text-primary hover:underline"
                      href={`https://www.youtube.com/channel/${source.channelId}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {name || source.channelId}
                    </a>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span>订阅数 {source.subscribers ?? '未知'}</span>
                      {(country ?? source.country) && (
                        <Badge variant="neutral">
                          {formatCountryLabel(country ?? source.country)}
                        </Badge>
                      )}
                      {creatorType && (
                        <Badge variant="info">{creatorType}</Badge>
                      )}
                      {email ? (
                        <Badge variant="success">{email}</Badge>
                      ) : (
                        <span>未在简介发现邮箱</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal break-words">
                    <a
                      className="text-primary hover:underline"
                      href={`https://www.youtube.com/watch?v=${source.videoId}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {source.videoTitle}
                    </a>
                    <div className="text-xs text-muted-foreground">
                      {source.keyword} · {dateTime(source.collectedAt)}
                    </div>
                  </TableCell>
                  <TableCell>
                    {saved[token] ? (
                      <Badge variant="success">{saved[token]}</Badge>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={save.isPending || search.isPending}
                        aria-label={`入库 ${name || source.channelId}`}
                        onClick={() => save.mutate(token)}
                      >
                        入库
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
