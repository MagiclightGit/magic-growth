import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Assignee, TaskInput, WorkflowTask } from '@guangmo/contracts';
import {
  formatZodError,
  taskInput,
  taskStatusLabels,
  taskTransitions,
} from '@guangmo/contracts';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { memberQuery } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ChoiceSelect } from '@/components/choice-select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { ErrorState, Loading } from '@/components/page-state';

export type TaskFormValue = TaskInput & {
  status?: WorkflowTask['status'];
  result?: string;
};

const fieldIdMap: Record<string, string> = {
  title: 'task-title',
  assigneeId: 'task-assignee',
  channel: 'task-channel',
  dueAt: 'task-due',
  priority: 'task-priority',
  kind: 'task-kind',
};

export function TaskEditor({
  title,
  task,
  busy,
  onSave,
  onClose,
}: {
  title: string;
  task?: WorkflowTask;
  busy: boolean;
  onSave: (value: TaskFormValue) => void;
  onClose: () => void;
}) {
  const currentMember = useQuery(memberQuery);
  const members = useQuery({
    queryKey: ['task-assignees'],
    queryFn: () => api<Assignee[]>('/tasks/assignees'),
  });
  const [selectedAssigneeId, setSelectedAssigneeId] = useState<string>(
    task?.assigneeId ?? '',
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Only default assignee when the sole selectable assignee is the current user.
  const assigneeId =
    selectedAssigneeId ||
    (!task &&
    members.data?.length === 1 &&
    currentMember.data?.id &&
    members.data[0]?.id === currentMember.data.id
      ? members.data[0].id
      : '');

  function focusFirstInvalid(errors: Record<string, string>) {
    const firstKey = Object.keys(errors).find((key) => fieldIdMap[key]);
    if (!firstKey) return;
    const target = document.getElementById(fieldIdMap[firstKey]!);
    if (target) {
      target.focus();
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{task ? '更新任务' : '情报转任务'}</DialogTitle>
          <DialogDescription>
            关联情报与来源，记录负责人和执行结果。带 * 为必填项。
          </DialogDescription>
        </DialogHeader>
        {members.isPending ? (
          <Loading />
        ) : members.error ? (
          <ErrorState error={members.error} />
        ) : (
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const f = new FormData(event.currentTarget);
              const rawDue = String(f.get('dueAt') ?? '').trim();
              let dueAt: string | null = null;
              if (rawDue) {
                const parsedDue = new Date(rawDue);
                if (Number.isNaN(parsedDue.getTime())) {
                  const errors = { dueAt: '截止时间格式无效，请重新选择' };
                  setFieldErrors(errors);
                  focusFirstInvalid(errors);
                  toast.error(errors.dueAt);
                  return;
                }
                dueAt = parsedDue.toISOString();
              }
              const value = {
                title: String(f.get('title') ?? ''),
                kind: task?.kind ?? String(f.get('kind') ?? 'content'),
                channel: String(f.get('channel') ?? ''),
                assigneeId,
                dueAt,
                priority: String(f.get('priority') ?? 'normal'),
              };
              const parsed = taskInput.safeParse(value);
              if (!parsed.success) {
                const formatted = formatZodError(parsed.error);
                setFieldErrors(formatted.fieldErrors);
                focusFirstInvalid(formatted.fieldErrors);
                toast.error(formatted.message);
                return;
              }
              setFieldErrors({});
              onSave({
                ...parsed.data,
                ...(task
                  ? {
                      status: String(f.get('status')) as WorkflowTask['status'],
                      result: String(f.get('result')),
                    }
                  : {}),
              });
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="task-title">
                任务名称 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="task-title"
                name="title"
                defaultValue={task?.title ?? title}
                aria-invalid={Boolean(fieldErrors.title) || undefined}
                onChange={() => {
                  if (fieldErrors.title)
                    setFieldErrors((prev) => ({ ...prev, title: '' }));
                }}
                required
                minLength={2}
                maxLength={200}
              />
              {fieldErrors.title && (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors.title}
                </p>
              )}
            </div>
            {!task && (
              <div className="space-y-2">
                <Label htmlFor="task-kind">
                  任务类型 <span className="text-destructive">*</span>
                </Label>
                <ChoiceSelect
                  id="task-kind"
                  label="任务类型"
                  name="kind"
                  defaultValue="content"
                  options={[
                    { value: 'content', label: '选题任务' },
                    { value: 'outreach', label: '建联任务' },
                  ]}
                />
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="task-assignee">
                  负责人 <span className="text-destructive">*</span>
                </Label>
                <ChoiceSelect
                  id="task-assignee"
                  label="负责人"
                  placeholder="请选择负责人"
                  name="assigneeId"
                  value={assigneeId || undefined}
                  invalid={Boolean(fieldErrors.assigneeId)}
                  onValueChange={(nextValue) => {
                    setSelectedAssigneeId(nextValue);
                    if (fieldErrors.assigneeId)
                      setFieldErrors((prev) => ({ ...prev, assigneeId: '' }));
                  }}
                  options={members.data.map((m) => ({
                    value: m.id,
                    label: m.name,
                  }))}
                />
                {fieldErrors.assigneeId && (
                  <p role="alert" className="text-xs text-destructive">
                    {fieldErrors.assigneeId}
                  </p>
                )}
                {task &&
                  !members.data.some((m) => m.id === task.assigneeId) && (
                    <p className="text-xs text-destructive">
                      原负责人不可用，请重新选择。
                    </p>
                  )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="task-priority">
                  优先级 <span className="text-destructive">*</span>
                </Label>
                <ChoiceSelect
                  id="task-priority"
                  label="优先级"
                  name="priority"
                  defaultValue={task?.priority ?? 'normal'}
                  options={[
                    { value: 'low', label: '低' },
                    { value: 'normal', label: '普通' },
                    { value: 'high', label: '高' },
                  ]}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="task-channel">
                渠道 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="task-channel"
                name="channel"
                defaultValue={task?.channel ?? ''}
                placeholder="例如 TikTok、Instagram、邮件"
                aria-invalid={Boolean(fieldErrors.channel) || undefined}
                onChange={() => {
                  if (fieldErrors.channel)
                    setFieldErrors((prev) => ({ ...prev, channel: '' }));
                }}
                required
                maxLength={80}
              />
              {fieldErrors.channel && (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors.channel}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="task-due">截止时间</Label>
              <Input
                id="task-due"
                name="dueAt"
                type="datetime-local"
                aria-invalid={Boolean(fieldErrors.dueAt) || undefined}
                onChange={() => {
                  if (fieldErrors.dueAt)
                    setFieldErrors((prev) => ({ ...prev, dueAt: '' }));
                }}
                defaultValue={
                  task?.dueAt
                    ? new Date(
                        Date.parse(task.dueAt) -
                          new Date(task.dueAt).getTimezoneOffset() * 60000,
                      )
                        .toISOString()
                        .slice(0, 16)
                    : ''
                }
              />
              {fieldErrors.dueAt && (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors.dueAt}
                </p>
              )}
            </div>
            {task && (
              <>
                <div className="space-y-2">
                  <Label>状态</Label>
                  <ChoiceSelect
                    label="任务状态"
                    name="status"
                    defaultValue={task.status}
                    options={[task.status, ...taskTransitions[task.status]].map(
                      (value) => ({ value, label: taskStatusLabels[value] }),
                    )}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="task-result">结果 / 失败原因</Label>
                  <Textarea
                    id="task-result"
                    name="result"
                    defaultValue={task.result ?? ''}
                    rows={5}
                    maxLength={12000}
                  />
                </div>
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={onClose}
              >
                取消
              </Button>
              <Button disabled={busy || members.data.length === 0}>
                {busy ? '保存中…' : '保存任务'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
