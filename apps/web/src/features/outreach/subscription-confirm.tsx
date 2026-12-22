import { useId, useRef } from 'react';
import { Button } from '@/components/ui/button';

export function SubscriptionConfirm({
  recipient,
  revoke = false,
  onConfirm,
  disabled,
}: {
  recipient: string;
  revoke?: boolean;
  onConfirm: () => void;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const label = revoke ? '撤销退订' : '标记为退订';
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => dialog.current?.showModal()}
      >
        {label}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border bg-card p-5 text-foreground shadow-lg backdrop:bg-black/40"
      >
        <h3 id={title} className="font-semibold">
          确认{label}？
        </h3>
        <p className="my-2 break-all text-sm">{recipient}</p>
        <p className="text-sm text-muted-foreground">
          {revoke
            ? '所有发件箱将解除对此邮箱的退订限制。排队中的邮件可能按原计划发出，失败邮件不会自动重发。'
            : '这封回信将标为退订，所有发件箱都将停止向此邮箱发送建联邮件。改回其他分类不会解除限制，只有管理员能撤销。'}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => dialog.current?.close()}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            variant={revoke ? 'default' : 'destructive'}
            disabled={disabled}
            onClick={() => {
              dialog.current?.close();
              onConfirm();
            }}
          >
            确认{label}
          </Button>
        </div>
      </dialog>
    </>
  );
}
