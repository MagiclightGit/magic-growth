import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  replyCategory,
  type OutreachInboxItem,
  type ReplyCategory,
} from '@guangmo/contracts';
import { EmptyState, ErrorState, Loading } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, dateTime } from '@/lib/api';
import { MailPreview } from './outreach-mail-preview';

export function OutreachInbox({
  base,
  onCreator,
  actorId,
  decisions = false,
}: {
  base: string;
  onCreator: (id: string) => void;
  actorId?: string;
  decisions?: boolean;
}) {
  const client = useQueryClient();
  const queryKey = ['outreach-inbox', base, decisions];
  const inbox = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (pageParam) params.set('before', pageParam);
      if (decisions) params.set('view', 'decisions');
      return api<OutreachInboxItem[]>(`${base}/inbox?${params}`);
    },
    initialPageParam: '',
    getNextPageParam: (page) =>
      page.length === 50 ? page.at(-1)?.id : undefined,
    refetchInterval: 10000,
  });
  const review = useMutation({
    mutationFn: ({ id, category }: { id: string; category?: ReplyCategory }) =>
      api(`${base}/inbox/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ category }),
      }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['outreach-inbox', base] }),
        client.invalidateQueries({ queryKey: ['outreach-today', base] }),
      ]),
  });
  const rows = inbox.data?.pages.flat() ?? [];
  return (
    <section
      aria-label={decisions ? '我的决策收件箱' : '统一回信'}
      className="rounded-lg border bg-card"
    >
      <h2 className="p-3 text-sm font-semibold">
        {decisions ? '我的决策收件箱' : '统一回信'}
      </h2>
      {review.error && (
        <p role="alert" className="px-3 text-xs text-status-danger-fg">
          {review.error.message}
        </p>
      )}
      {inbox.isPending && <Loading />}
      {inbox.error && (
        <ErrorState error={inbox.error} retry={() => void inbox.refetch()} />
      )}
      {inbox.isSuccess && !rows.length && (
        <EmptyState
          title={decisions ? '暂无待处理回信' : '暂无已同步回信'}
          description={
            decisions
              ? '已接手且待分类或分类为不确定的回信会显示在这里。'
              : '发件池同步到的回信会显示在这里。'
          }
        />
      )}
      {rows.length > 0 && (
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[26%] px-2 sm:px-3 md:w-[18%]">
                创作者
              </TableHead>
              <TableHead className="hidden w-[19%] md:table-cell">
                发件人邮箱
              </TableHead>
              <TableHead>主题和回信摘要</TableHead>
              <TableHead className="hidden w-[18%] md:table-cell">
                原发件邮箱
              </TableHead>
              <TableHead className="w-[25%] px-2 md:w-[22%] md:px-3">
                处理
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="px-2 whitespace-normal [overflow-wrap:anywhere] sm:px-3">
                  <Button
                    size="sm"
                    variant="link"
                    className="h-auto max-w-full justify-start px-0 text-left whitespace-normal break-words"
                    onClick={() => onCreator(row.creatorId)}
                  >
                    {row.creatorName || '打开创作者'}
                  </Button>
                  <p className="mt-1 text-xs text-muted-foreground md:hidden">
                    {row.sender}
                  </p>
                </TableCell>
                <TableCell className="hidden text-xs whitespace-normal [overflow-wrap:anywhere] md:table-cell">
                  {row.sender}
                </TableCell>
                <TableCell className="whitespace-normal [overflow-wrap:anywhere]">
                  <MailPreview endpoint={`${base}/inbox/${row.id}`} row={row} />
                </TableCell>
                <TableCell className="hidden text-xs whitespace-normal break-all md:table-cell">
                  <p>{row.mailbox}</p>
                  <p className="text-muted-foreground tabular-nums">
                    {dateTime(row.receivedAt)}
                  </p>
                </TableCell>
                <TableCell className="space-y-1 px-2 whitespace-normal [overflow-wrap:anywhere] md:px-3">
                  <Badge
                    variant={
                      row.category === '有意向'
                        ? 'success'
                        : row.category
                          ? 'neutral'
                          : 'warning'
                    }
                  >
                    {row.category ?? '待分类'}
                  </Badge>
                  <p className="text-xs text-muted-foreground">
                    {row.ownerName ?? (row.ownerId ? '已认领' : '未认领')}
                  </p>
                  {actorId && !row.ownerId && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={review.isPending}
                      onClick={() => review.mutate({ id: row.id })}
                    >
                      接手
                    </Button>
                  )}
                  {actorId && actorId === row.ownerId && (
                    <form
                      className="flex flex-wrap items-center gap-1"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const value = new FormData(event.currentTarget).get(
                          'category',
                        );
                        const category = replyCategory.safeParse(value);
                        if (category.success && !review.isPending)
                          review.mutate({
                            id: row.id,
                            category: category.data,
                          });
                      }}
                    >
                      <label
                        className="sr-only"
                        htmlFor={`reply-category-${row.id}`}
                      >
                        回信分类
                      </label>
                      <select
                        key={row.category}
                        id={`reply-category-${row.id}`}
                        name="category"
                        required
                        defaultValue={row.category ?? ''}
                        className="h-8 max-w-full rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="">选择分类</option>
                        {replyCategory.options.map((category) => (
                          <option key={category}>{category}</option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="outline"
                        type="submit"
                        disabled={review.isPending}
                      >
                        保存
                      </Button>
                    </form>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {inbox.hasNextPage && (
        <div className="border-t p-2">
          <Button
            size="sm"
            variant="outline"
            disabled={inbox.isFetchingNextPage}
            onClick={() => void inbox.fetchNextPage()}
          >
            加载更多
          </Button>
        </div>
      )}
    </section>
  );
}
