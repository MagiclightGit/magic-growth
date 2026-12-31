import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  personalizeOutreach,
  personalTemplateInput,
  type PersonalTemplate,
  type OutreachMailTemplate,
} from '@guangmo/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, post } from '@/lib/api';
export function usePersonalTemplate(
  base: string,
  actorId: string,
  custom: boolean,
  previewName?: string,
) {
  const client = useQueryClient();
  const queryKey = ['personal-template', base, actorId];
  const path = `${base}/my-template`;
  const personal = useQuery({
    queryKey,
    enabled: custom,
    queryFn: () =>
      api<{
        saved: PersonalTemplate | null;
        sources: Pick<
          OutreachMailTemplate,
          'id' | 'name' | 'subject' | 'body'
        >[];
      }>(path),
  });
  const [draft, setDraft] = useState<PersonalTemplate | null>(null);
  const current = draft ??
    personal.data?.saved ?? { subject: '', body: '', revision: 0 };
  const [preview, setPreview] = useState(false);
  const rendered = personalizeOutreach(current, previewName ?? 'Alex');
  const save = useMutation({
    mutationFn: () => post<PersonalTemplate>(path, current),
    onSuccess: (saved) => {
      client.setQueryData(queryKey, { ...personal.data, saved });
      setDraft(null);
      toast.success('已保存到我的模板，未发送邮件');
    },
  });
  return {
    personal,
    current,
    draft,
    setDraft,
    save,
    preview,
    setPreview,
    rendered,
    previewName,
  };
}
export function PersonalEditor({
  editor,
  busy = false,
  batch = false,
}: {
  editor: ReturnType<typeof usePersonalTemplate>;
  busy?: boolean;
  batch?: boolean;
}) {
  const {
    personal,
    current,
    draft,
    setDraft,
    save,
    preview,
    setPreview,
    rendered,
    previewName,
  } = editor;
  return (
    <fieldset className="min-w-0 space-y-2" disabled={save.isPending || busy}>
      <div className="flex flex-wrap items-center gap-2">
        <strong>我的自定义模板</strong>
        <span className="text-muted-foreground">
          仅自己在当前产品下可用。用 {'{{name}}'} 插入创作者姓名。
        </span>
        {!!personal.data?.sources.length && (
          <select
            className="h-8 rounded-md border bg-card px-2"
            aria-label="复制固定模板"
            value=""
            onChange={(event) => {
              const source = personal.data?.sources.find(
                (item) => item.id === event.target.value,
              );
              if (
                source &&
                (!draft || window.confirm('用模板替换当前未保存的内容？'))
              )
                setDraft({
                  subject: source.subject,
                  body: source.body,
                  revision: current.revision,
                });
            }}
          >
            <option value="" disabled>
              复制固定模板为纯文本
            </option>
            {personal.data.sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {personal.isLoading && <p>正在加载个人模板…</p>}
      {personal.error && (
        <p role="alert">
          {personal.error.message}{' '}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void personal.refetch()}
          >
            重试
          </Button>
        </p>
      )}
      <label className="grid gap-1">
        <span className="font-medium">邮件主题</span>
        <Input
          name="subject"
          required
          maxLength={120}
          value={current.subject}
          disabled={personal.isLoading}
          onChange={(event) =>
            setDraft({ ...current, subject: event.target.value })
          }
        />
      </label>
      <label className="grid gap-1">
        <span className="font-medium">邮件正文</span>
        <Textarea
          name="body"
          required
          rows={6}
          maxLength={10000}
          value={current.body}
          disabled={personal.isLoading}
          onChange={(event) =>
            setDraft({ ...current, body: event.target.value })
          }
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={
            !draft ||
            !personal.data ||
            !personalTemplateInput.safeParse(current).success
          }
          onClick={() => save.mutate()}
        >
          保存我的模板
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={preview}
          onClick={() => setPreview(!preview)}
        >
          {preview ? '收起预览' : '预览邮件'}
        </Button>
        {draft && (
          <span className="text-muted-foreground">
            尚未保存{batch ? '，发送使用当前内容' : ''}
          </span>
        )}
      </div>
      {save.error && (
        <p role="alert" className="text-status-danger-fg">
          {save.error.message}{' '}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={async () => {
              if (
                window.confirm('放弃未保存的内容并重新加载？') &&
                (await personal.refetch()).isSuccess
              ) {
                setDraft(null);
                save.reset();
              }
            }}
          >
            重新加载
          </Button>
        </p>
      )}
      {preview && (
        <div className="space-y-2 rounded-md border p-3 wrap-anywhere">
          <p className="text-muted-foreground">
            {previewName ? `收件人：${previewName}` : '示例收件人：Alex'}
          </p>
          <strong>{rendered.subject}</strong>
          <p className="whitespace-pre-wrap">{rendered.body}</p>
        </div>
      )}
    </fieldset>
  );
}
