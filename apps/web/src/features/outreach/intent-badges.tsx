import { riskResults, type OutreachReply } from '@guangmo/contracts';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { dateTime, post } from '@/lib/api';
import { Badge } from '@/components/ui/badge';

export function IntentBadges({
  reply,
  base,
  writable,
}: {
  reply: Pick<
    OutreachReply,
    'id' | 'sender' | 'intent' | 'resolution' | 'unsubscribed'
  >;
  base?: string;
  writable?: boolean;
}) {
  const { intent, resolution, unsubscribed } = reply;
  if (!intent) return null;
  if (resolution)
    return (
      <>
        <Badge variant="success">已处理</Badge>
        {base && (
          <span className="max-w-full whitespace-pre-wrap break-words text-xs text-muted-foreground">
            {resolution.result} · {resolution.actorName} ·{' '}
            {dateTime(resolution.at)}
            {resolution.note && ` · ${resolution.note}`}
          </span>
        )}
      </>
    );
  return (
    <>
      {intent.complaint && <Badge variant="danger">投诉风险 · 待核查</Badge>}
      {intent.removal && <Badge variant="warning">移除请求待核实</Badge>}
      {intent.unsubscribe && !unsubscribed && (
        <Badge variant="warning">疑似要求停发 · 请核实退订</Badge>
      )}
      {base && writable && (intent.complaint || intent.removal) && (
        <ResolveRisk key={reply.id} base={base} reply={reply} />
      )}
    </>
  );
}

function ResolveRisk({
  base,
  reply,
}: {
  base: string;
  reply: Pick<OutreachReply, 'id' | 'sender' | 'unsubscribed'>;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: (data: FormData) =>
      post(`${base}/inbox/${reply.id}/resolve`, Object.fromEntries(data)),
    onSuccess: async () => {
      await Promise.all(
        ['outreach-detail', 'outreach-inbox', 'outreach-inbox-detail'].map(
          (key) => client.invalidateQueries({ queryKey: [key, base] }),
        ),
      );
      setOpen(false);
    },
  });
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          save.reset();
          setOpen(true);
        }}
      >
        确认处理
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!save.isPending) setOpen(next);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认处理回信风险</DialogTitle>
            <DialogDescription className="break-all">
              {reply.sender} · {reply.unsubscribed ? '已退订' : '未退订'}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              save.mutate(new FormData(event.currentTarget));
            }}
          >
            <fieldset className="space-y-2 text-sm" disabled={save.isPending}>
              <legend className="font-medium">处理结果</legend>
              {riskResults.map((result) => (
                <label
                  key={result}
                  className="flex items-center gap-2 rounded-md border p-2 has-[:checked]:border-primary has-[:disabled]:text-muted-foreground"
                >
                  <input
                    type="radio"
                    className="accent-primary"
                    required
                    name="result"
                    value={result}
                    disabled={result === riskResults[0] && !reply.unsubscribed}
                  />
                  {result}
                </label>
              ))}
            </fieldset>
            <label className="block text-sm">
              处理备注（选填）
              <Textarea
                className="mt-2"
                name="note"
                maxLength={500}
                placeholder="记录核查情况，最多 500 字"
              />
            </label>
            <p className="text-xs text-muted-foreground">
              仅记录本封回信的处理结果，提交后不可修改。不会改变退订状态、删除联系人或发送邮件。
            </p>
            {save.error && (
              <p role="alert" className="text-sm text-status-danger-fg">
                {save.error.message}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() => setOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? '保存中…' : '确认处理'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
