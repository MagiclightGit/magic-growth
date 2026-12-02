import { useProducts } from '@/features/products/product-context';
import { useState } from 'react';
import {
  candidateInput,
  categoryLabels,
  claimTypeLabels,
  formatZodError,
  verticalLabels,
  type Candidate,
  type CandidateInput,
} from '@guangmo/contracts';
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
import { toast } from 'sonner';

const fieldIdMap: Record<string, string> = {
  title: 'candidate-title',
  summary: 'candidate-summary',
  publishedAt: 'published-at',
  eventStartsAt: 'event-start',
  eventEndsAt: 'event-end',
  language: 'candidate-language',
  tags: 'candidate-tags',
  suggestedAction: 'candidate-action',
};

function DateOrIsoInput({
  id,
  name,
  label,
  value,
  placeholder,
  error,
  onChange,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  placeholder: string;
  error?: string;
  onChange: (next: string) => void;
}) {
  const calendarValue = /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0, 10)
    : '';
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-1.5">
        <Input
          id={id}
          name={name}
          value={value}
          placeholder={placeholder}
          aria-invalid={Boolean(error) || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        <Input
          type="date"
          aria-label={`选择${label}`}
          className="w-9 shrink-0 px-1.5"
          value={calendarValue}
          onChange={(event) => {
            if (event.target.value) onChange(event.target.value);
          }}
        />
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          格式：YYYY-MM-DD 或带时区的 ISO 时间（如 2026-11-25T10:00:00+08:00）
        </p>
      )}
    </div>
  );
}

export function CandidateEditor({
  candidate,
  busy,
  onSave,
  onClose,
}: {
  candidate: Candidate;
  busy: boolean;
  onSave: (payload: CandidateInput) => void;
  onClose: () => void;
}) {
  const { products } = useProducts();
  const [sources, setSources] = useState(candidate.sources);
  const [publishedAt, setPublishedAt] = useState(candidate.publishedAt ?? '');
  const [eventStartsAt, setEventStartsAt] = useState(
    candidate.eventStartsAt ?? '',
  );
  const [eventEndsAt, setEventEndsAt] = useState(candidate.eventEndsAt ?? '');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function clearError(key: string) {
    if (!fieldErrors[key]) return;
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function focusFirstInvalid(errors: Record<string, string>) {
    for (const key of Object.keys(errors)) {
      const directId = fieldIdMap[key];
      if (directId) {
        const element = document.getElementById(directId);
        if (element) {
          element.focus();
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      const sourceMatch = /^sources\.(\d+)\.(url|title|evidence)$/.exec(key);
      if (sourceMatch) {
        const element = document.getElementById(
          `candidate-source-${sourceMatch[1]}-${sourceMatch[2]}`,
        );
        if (element) {
          element.focus();
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>编辑候选情报</DialogTitle>
          <DialogDescription>
            核实摘要与依据后再入库。带 * 为必填项。
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const raw = {
              title: form.get('title'),
              summary: form.get('summary'),
              product: candidate.product,
              market: form.get('market'),
              category: form.get('category'),
              claimType: form.get('claimType'),
              vertical: form.get('vertical') || undefined,
              publishedAt: publishedAt.trim() || null,
              eventStartsAt: eventStartsAt.trim() || null,
              eventEndsAt: eventEndsAt.trim() || null,
              sourceTimes: candidate.sourceTimes?.filter((time) =>
                sources.some((source) => source.url === time.url),
              ),
              language: form.get('language') || null,
              tags: String(form.get('tags'))
                .split(/[,，]/)
                .map((t) => t.trim())
                .filter(Boolean),
              suggestedAction: form.get('suggestedAction'),
              sources,
            };
            const result = candidateInput.safeParse(raw);
            if (!result.success) {
              const formatted = formatZodError(result.error);
              setFieldErrors(formatted.fieldErrors);
              focusFirstInvalid(formatted.fieldErrors);
              toast.error(formatted.message);
              return;
            }
            setFieldErrors({});
            onSave(result.data);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="candidate-title">
              标题 <span className="text-destructive">*</span>
            </Label>
            <Input
              id="candidate-title"
              name="title"
              defaultValue={candidate.title}
              aria-invalid={Boolean(fieldErrors.title) || undefined}
              onChange={() => clearError('title')}
              required
              maxLength={200}
            />
            {fieldErrors.title && (
              <p role="alert" className="text-xs text-destructive">
                {fieldErrors.title}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="candidate-summary">
              摘要 <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="candidate-summary"
              name="summary"
              defaultValue={candidate.summary}
              aria-invalid={Boolean(fieldErrors.summary) || undefined}
              onChange={() => clearError('summary')}
              required
              minLength={5}
              maxLength={12000}
              rows={5}
            />
            {fieldErrors.summary && (
              <p role="alert" className="text-xs text-destructive">
                {fieldErrors.summary}
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>产品</Label>
              <ChoiceSelect
                label="适用产品"
                disabled
                name="product"
                defaultValue={candidate.product}
                options={products.map((p) => ({
                  value: p.id,
                  label: p.name,
                }))}
              />
            </div>
            <div className="space-y-2">
              <Label>市场</Label>
              <ChoiceSelect
                label="适用市场"
                name="market"
                defaultValue={candidate.market}
                options={[
                  { value: 'US', label: '美国' },
                  { value: 'UK', label: '英国' },
                  { value: 'EU', label: '欧洲' },
                  { value: 'Global', label: '全球' },
                ]}
              />
            </div>
            <div className="space-y-2">
              <Label>类型</Label>
              <ChoiceSelect
                label="情报类型"
                name="category"
                defaultValue={candidate.category}
                options={Object.entries(categoryLabels).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </div>
            <div className="space-y-2">
              <Label>所属行业</Label>
              <ChoiceSelect
                label="所属行业"
                name="vertical"
                defaultValue={candidate.vertical}
                options={Object.entries(verticalLabels).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </div>
            <div className="space-y-2">
              <Label>信息性质</Label>
              <ChoiceSelect
                label="信息性质"
                name="claimType"
                defaultValue={candidate.claimType}
                options={Object.entries(claimTypeLabels).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </div>
            <DateOrIsoInput
              id="published-at"
              name="publishedAt"
              label="来源发布日期 / 时间"
              value={publishedAt}
              placeholder="2026-11-25"
              error={fieldErrors.publishedAt}
              onChange={(next) => {
                setPublishedAt(next);
                clearError('publishedAt');
              }}
            />
            <DateOrIsoInput
              id="event-start"
              name="eventStartsAt"
              label="活动开始日期 / 时间"
              value={eventStartsAt}
              placeholder="2026-11-20"
              error={fieldErrors.eventStartsAt}
              onChange={(next) => {
                setEventStartsAt(next);
                clearError('eventStartsAt');
                clearError('eventEndsAt');
              }}
            />
            <DateOrIsoInput
              id="event-end"
              name="eventEndsAt"
              label="活动结束日期 / 时间"
              value={eventEndsAt}
              placeholder="2026-11-22"
              error={fieldErrors.eventEndsAt}
              onChange={(next) => {
                setEventEndsAt(next);
                clearError('eventEndsAt');
              }}
            />
            <div className="space-y-2">
              <Label htmlFor="candidate-language">原文语言</Label>
              <Input
                id="candidate-language"
                name="language"
                defaultValue={candidate.language ?? ''}
                placeholder="未知"
                aria-invalid={Boolean(fieldErrors.language) || undefined}
                onChange={() => clearError('language')}
                maxLength={20}
              />
              {fieldErrors.language && (
                <p role="alert" className="text-xs text-destructive">
                  {fieldErrors.language}
                </p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="candidate-tags">标签</Label>
            <Input
              id="candidate-tags"
              name="tags"
              defaultValue={candidate.tags.join('，')}
              placeholder="以逗号分隔"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="candidate-action">建议行动</Label>
            <Textarea
              id="candidate-action"
              name="suggestedAction"
              defaultValue={candidate.suggestedAction}
              maxLength={2000}
            />
          </div>
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium">
              来源与依据 <span className="text-destructive">*</span>
            </legend>
            {fieldErrors.sources && (
              <p role="alert" className="text-xs text-destructive">
                {fieldErrors.sources}
              </p>
            )}
            {sources.map((source, index) => {
              const urlError = fieldErrors[`sources.${index}.url`];
              const evidenceError = fieldErrors[`sources.${index}.evidence`];
              return (
                <div key={index} className="space-y-2 rounded-lg border p-3">
                  <div className="space-y-1">
                    <Input
                      id={`candidate-source-${index}-url`}
                      aria-label={`来源 ${index + 1} 链接`}
                      aria-invalid={Boolean(urlError) || undefined}
                      type="url"
                      placeholder="https://"
                      value={source.url}
                      readOnly={
                        !candidate.runId &&
                        !candidate.collectionRunId &&
                        index === 0
                      }
                      required
                      onChange={(e) => {
                        clearError(`sources.${index}.url`);
                        setSources(
                          sources.map((v, i) =>
                            i === index ? { ...v, url: e.target.value } : v,
                          ),
                        );
                      }}
                    />
                    {urlError && (
                      <p role="alert" className="text-xs text-destructive">
                        {urlError}
                      </p>
                    )}
                  </div>
                  <Input
                    id={`candidate-source-${index}-title`}
                    aria-label={`来源 ${index + 1} 标题`}
                    value={source.title}
                    maxLength={300}
                    placeholder="来源标题"
                    onChange={(e) =>
                      setSources(
                        sources.map((v, i) =>
                          i === index ? { ...v, title: e.target.value } : v,
                        ),
                      )
                    }
                  />
                  <div className="space-y-1">
                    <Textarea
                      id={`candidate-source-${index}-evidence`}
                      aria-label={`来源 ${index + 1} 依据`}
                      aria-invalid={Boolean(evidenceError) || undefined}
                      placeholder="填写可核验的来源摘录或依据（必填）"
                      value={source.evidence}
                      required
                      maxLength={2000}
                      onChange={(e) => {
                        clearError(`sources.${index}.evidence`);
                        setSources(
                          sources.map((v, i) =>
                            i === index
                              ? { ...v, evidence: e.target.value }
                              : v,
                          ),
                        );
                      }}
                    />
                    {evidenceError && (
                      <p role="alert" className="text-xs text-destructive">
                        {evidenceError}
                      </p>
                    )}
                  </div>
                  {sources.length > 1 &&
                    (candidate.runId ||
                      candidate.collectionRunId ||
                      index > 0) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setSources(sources.filter((_, i) => i !== index))
                        }
                      >
                        移除来源
                      </Button>
                    )}
                </div>
              );
            })}
            {sources.length < 10 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setSources([...sources, { url: '', title: '', evidence: '' }])
                }
              >
                添加来源
              </Button>
            )}
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button disabled={busy}>{busy ? '保存中…' : '保存修改'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
