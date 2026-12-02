import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GitBranch, Plus, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  canWrite,
  formatZodError,
  studioCategoryLabels,
  studioTemplateInput,
  studioTemplateStatusLabels,
  studioTemplateVersionInput,
  type StudioCategory,
  type StudioTemplate,
  type StudioTemplateStatus,
} from '@guangmo/contracts';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';
import {
  ProductField,
  ProductName,
  useProducts,
} from '@/features/products/product-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeading,
} from '@/components/page-state';

const statusVariant: Record<
  StudioTemplateStatus,
  'neutral' | 'info' | 'success' | 'danger'
> = {
  candidate: 'neutral',
  testing: 'info',
  preferred: 'success',
  disabled: 'danger',
};

export default function StudioTemplatesPage() {
  const { product } = useProducts();
  const [creating, setCreating] = useState(false);
  const [editingStatus, setEditingStatus] = useState<StudioTemplate | null>(
    null,
  );
  const [editingRecipe, setEditingRecipe] = useState<StudioTemplate | null>(
    null,
  );
  const [nextStatus, setNextStatus] = useState<StudioTemplateStatus>('testing');
  const [nextAutoAdopt, setNextAutoAdopt] = useState(false);

  const client = useQueryClient();
  const member = useQuery(memberQuery);
  const writable = canWrite(member.data?.role ?? 'viewer');

  const query = useQuery({
    queryKey: ['studio-templates', product],
    queryFn: () =>
      api<StudioTemplate[]>(
        '/studio/templates' +
          (product ? '?' + new URLSearchParams({ product }) : ''),
      ),
  });

  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['studio-templates'] });
  };

  const create = useMutation({
    mutationFn: (payload: unknown) =>
      post<StudioTemplate>('/studio/templates', payload),
    onSuccess: () => {
      setCreating(false);
      refresh();
      toast.success('候选模板已创建（默认关闭自动采用）');
    },
    onError: (err) => toast.error(err.message),
  });

  const updateStatus = useMutation({
    mutationFn: () =>
      api(`/studio/templates/${editingStatus!.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          autoAdopt: nextAutoAdopt,
          revision: editingStatus!.revision,
        }),
      }),
    onSuccess: () => {
      setEditingStatus(null);
      refresh();
      toast.success('维护状态已更新（未改变模板版本号）');
    },
    onError: (err) => toast.error(err.message),
  });

  const saveNewVersion = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: unknown }) =>
      post(`/studio/templates/${id}/versions`, payload),
    onSuccess: () => {
      setEditingRecipe(null);
      refresh();
      toast.success(
        '已保存新配方版本：样本已清空并回到“测试中”，默认关闭自动采用',
      );
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <>
      <PageHeading
        title="套路与模板"
        description="管理可复用的短视频表达配方与画布绑定。配方改动产生新版本并独立统计自有样本，不继承旧版涨粉结论。"
        action={
          writable && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" />
              新建候选模板
            </Button>
          )
        }
      />

      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !query.data.length ? (
        <EmptyState
          title="还没有套路模板"
          description="可在此新建候选模板，或在灵感库中将高表现参考视频一键沉淀为候选模板。"
        />
      ) : (
        <div className="space-y-4">
          {query.data.map((tpl) => (
            <article
              key={tpl.id}
              className="space-y-3 rounded-lg border bg-card p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">
                      {tpl.name}
                    </h2>
                    <Badge variant={statusVariant[tpl.status]}>
                      {studioTemplateStatusLabels[tpl.status]}
                    </Badge>
                    <Badge variant="neutral">
                      v{tpl.currentVersion.version}
                    </Badge>
                    <Badge variant={tpl.autoAdopt ? 'success' : 'neutral'}>
                      {tpl.autoAdopt ? '自动采用：开' : '自动采用：关'}
                    </Badge>
                    {tpl.currentVersion.canvasBinding && (
                      <Badge
                        variant={
                          tpl.currentVersion.canvasVerified ? 'info' : 'warning'
                        }
                      >
                        画布：{tpl.currentVersion.canvasBinding}
                        {tpl.currentVersion.canvasVerified
                          ? '（已验收）'
                          : '（待验收）'}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    <ProductName id={tpl.product} /> · 时长{' '}
                    {tpl.currentVersion.durationSec}s · 来源：
                    {tpl.currentVersion.source} · 历史版本 {tpl.versions.length}{' '}
                    个
                  </p>
                </div>
                {writable && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingStatus(tpl);
                        setNextStatus(tpl.status);
                        setNextAutoAdopt(tpl.autoAdopt);
                      }}
                    >
                      <Settings2 className="size-3.5" />
                      调整状态
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingRecipe(tpl)}
                    >
                      <GitBranch className="size-3.5" />
                      修改配方（新版本）
                    </Button>
                  </div>
                )}
              </div>

              <div className="grid gap-3 rounded-md bg-muted/35 p-3 text-xs md:grid-cols-2">
                <div>
                  <p className="font-medium text-foreground">开头钩子</p>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                    {tpl.currentVersion.hook}
                  </p>
                </div>
                <div>
                  <p className="font-medium text-foreground">正文结构</p>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                    {tpl.currentVersion.sequence}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span className="text-muted-foreground">适用题材：</span>
                  {tpl.currentVersion.categories.map((cat) => (
                    <Badge key={cat} variant="neutral">
                      {studioCategoryLabels[cat]}
                    </Badge>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span className="text-muted-foreground">模板变量：</span>
                  {tpl.currentVersion.variables.length
                    ? tpl.currentVersion.variables.map((v) => (
                        <Badge key={v} variant="outline">
                          {`{{${v}}}`}
                        </Badge>
                      ))
                    : '未设置'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 border-t pt-3 text-xs tabular-nums">
                <span>
                  当前版（v{tpl.currentVersion.version}）自有样本：
                  <strong className="text-foreground">
                    {tpl.totalSamples}
                  </strong>
                </span>
                <span>
                  播放中位数：
                  <strong className="text-foreground">
                    {tpl.medianViews ?? '—'}
                  </strong>
                </span>
                <span>
                  每千播放关注：
                  <strong className="text-foreground">
                    {tpl.followsPerThousand ?? '—'}
                  </strong>
                </span>
                {tpl.totalSamples < 5 && (
                  <span className="text-status-warning-fg">
                    小样本阶段不宣布稳定胜出（外部播放高不等于自有账号涨粉有效）
                  </span>
                )}
              </div>

              {tpl.performance.length > 0 && (
                <details className="rounded-md border p-2.5 text-xs">
                  <summary className="cursor-pointer font-medium">
                    同平台 / 账号 / 观察窗复盘明细（{tpl.performance.length}{' '}
                    组，含历史版本）
                  </summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[540px] text-left">
                      <thead className="border-b text-muted-foreground">
                        <tr>
                          <th className="py-1.5 pr-3">版本</th>
                          <th className="py-1.5 pr-3">平台 / 账号</th>
                          <th className="py-1.5 pr-3">观察窗</th>
                          <th className="py-1.5 pr-3">样本数</th>
                          <th className="py-1.5 pr-3">播放中位数</th>
                          <th className="py-1.5">每千播放关注</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y tabular-nums">
                        {tpl.performance.map((row, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 pr-3">v{row.version}</td>
                            <td className="py-1.5 pr-3">
                              {row.platform} · {row.account}
                            </td>
                            <td className="py-1.5 pr-3">{row.windowHours}h</td>
                            <td className="py-1.5 pr-3">
                              {row.sampleCount}
                              {row.smallSample ? '（小样本）' : ''}
                            </td>
                            <td className="py-1.5 pr-3">
                              {row.medianViews ?? '—'}
                            </td>
                            <td className="py-1.5">
                              {row.followsPerThousand ?? '未知'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}

              {tpl.versions.length > 1 && (
                <details className="rounded-md border p-2.5 text-xs">
                  <summary className="cursor-pointer font-medium">
                    配方版本历史（{tpl.versions.length}）
                  </summary>
                  <ul className="mt-2 space-y-1.5 text-muted-foreground">
                    {tpl.versions.map((ver) => (
                      <li key={ver.id} className="flex justify-between gap-2">
                        <span>
                          v{ver.version} · {ver.hook.slice(0, 60)}
                        </span>
                        <span className="tabular-nums">
                          {dateTime(ver.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </article>
          ))}
        </div>
      )}

      <TemplateFormDialog
        open={creating}
        title="新建候选模板"
        description="新模板默认处于“候选”状态并关闭自动采用，经验证后再开启测试。"
        product={product}
        busy={create.isPending}
        onClose={() => setCreating(false)}
        onSubmit={(payload) => create.mutate(payload)}
      />

      {editingRecipe && (
        <TemplateFormDialog
          open
          title={`修改配方：${editingRecipe.name}（将生成 v${editingRecipe.currentVersion.version + 1}）`}
          description="保存后将生成新版本，历史版本与表现完整保留，新版本清空自有样本并回到“测试中”、关闭自动采用。"
          product={editingRecipe.product}
          existing={editingRecipe}
          busy={saveNewVersion.isPending}
          onClose={() => setEditingRecipe(null)}
          onSubmit={(payload) =>
            saveNewVersion.mutate({ id: editingRecipe.id, payload })
          }
        />
      )}

      <Dialog
        open={Boolean(editingStatus)}
        onOpenChange={(open) => {
          if (!open) setEditingStatus(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>调整维护状态：{editingStatus?.name}</DialogTitle>
            <DialogDescription>
              仅调整状态与自动采用开关，不改变当前版本号（v
              {editingStatus?.currentVersion.version}
              ）。候选/停用禁止自动采用，优先复用须达到自有样本门槛。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>维护状态</Label>
              <select
                className="h-8 w-full rounded-md border bg-background px-2.5 text-xs"
                value={nextStatus}
                onChange={(e) => {
                  const val = e.target.value as StudioTemplateStatus;
                  setNextStatus(val);
                  if (val === 'candidate' || val === 'disabled') {
                    setNextAutoAdopt(false);
                  }
                }}
              >
                {Object.entries(studioTemplateStatusLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={nextAutoAdopt}
                disabled={
                  nextStatus === 'candidate' || nextStatus === 'disabled'
                }
                onChange={(e) => setNextAutoAdopt(e.target.checked)}
              />
              允许自动生产任务采用此模板
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditingStatus(null)}>
                取消
              </Button>
              <Button
                disabled={updateStatus.isPending}
                onClick={() => updateStatus.mutate()}
              >
                {updateStatus.isPending ? '保存中…' : '保存状态'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function TemplateFormDialog({
  open,
  title,
  description,
  product,
  existing,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description: string;
  product?: string;
  existing?: StudioTemplate;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: unknown) => void;
}) {
  const [selectedCategories, setSelectedCategories] = useState<
    StudioCategory[]
  >(existing?.currentVersion.categories ?? ['ai_tools', 'creator_economy']);

  function toggleCategory(cat: StudioCategory) {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat],
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            const variables = String(f.get('variables') ?? '')
              .split(/[,，]/)
              .map((v) => v.trim())
              .filter(Boolean);
            const base = {
              hook: String(f.get('hook') ?? ''),
              sequence: String(f.get('sequence') ?? ''),
              categories: selectedCategories,
              variables,
              durationSec: Number(f.get('durationSec') || 45),
              source: String(f.get('source') ?? '团队自建'),
              canvasBinding: String(f.get('canvasBinding') ?? ''),
              canvasVerified: f.get('canvasVerified') === 'on',
            };
            if (existing) {
              const parsed = studioTemplateVersionInput.safeParse(base);
              if (!parsed.success) {
                toast.error(formatZodError(parsed.error).message);
                return;
              }
              onSubmit(parsed.data);
            } else {
              const parsed = studioTemplateInput.safeParse({
                ...base,
                product: String(f.get('product') ?? ''),
                name: String(f.get('name') ?? ''),
              });
              if (!parsed.success) {
                toast.error(formatZodError(parsed.error).message);
                return;
              }
              onSubmit(parsed.data);
            }
          }}
        >
          {!existing && (
            <>
              <ProductField defaultValue={product} />
              <div className="space-y-1.5">
                <Label htmlFor="tpl-name">
                  模板名称 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="tpl-name"
                  name="name"
                  placeholder="例如：变化后三点解释 / 为什么突然火了 / 前后对照"
                  required
                />
              </div>
            </>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="tpl-hook">
              开头钩子 <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="tpl-hook"
              name="hook"
              rows={2}
              defaultValue={existing?.currentVersion.hook ?? ''}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-seq">
              正文结构 <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="tpl-seq"
              name="sequence"
              rows={3}
              defaultValue={existing?.currentVersion.sequence ?? ''}
              placeholder="例如：0-3s 抛出反差变化 → 3-18s 核验事实拆解 → 18-35s 原因与影响三点说明 → 35-45s 行动收尾"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label>
              适用题材 <span className="text-destructive">*</span>
            </Label>
            <div className="flex flex-wrap gap-1.5">
              {(
                Object.entries(studioCategoryLabels) as [
                  StudioCategory,
                  string,
                ][]
              ).map(([cat, label]) => (
                <Button
                  key={cat}
                  type="button"
                  size="sm"
                  variant={
                    selectedCategories.includes(cat) ? 'secondary' : 'outline'
                  }
                  onClick={() => toggleCategory(cat)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="tpl-vars">模板变量（逗号分隔）</Label>
              <Input
                id="tpl-vars"
                name="variables"
                defaultValue={(
                  existing?.currentVersion.variables ?? [
                    '核心事件',
                    '关键变化',
                    '来源出处',
                  ]
                ).join('，')}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-duration">目标时长（秒）</Label>
              <Input
                id="tpl-duration"
                name="durationSec"
                type="number"
                min={5}
                max={300}
                defaultValue={existing?.currentVersion.durationSec ?? 45}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-source">来源说明</Label>
              <Input
                id="tpl-source"
                name="source"
                defaultValue={existing?.currentVersion.source ?? '团队自建'}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-canvas">画布 ID（外部渲染绑定）</Label>
              <Input
                id="tpl-canvas"
                name="canvasBinding"
                defaultValue={existing?.currentVersion.canvasBinding ?? ''}
                placeholder="例如：canvas_news_flash_v1"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              name="canvasVerified"
              defaultChecked={existing?.currentVersion.canvasVerified ?? false}
            />
            画布变量绑定、字幕安全区与来源展示已逐一验收（仅登记 ID
            不等于已联调）
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button disabled={busy}>{busy ? '保存中…' : '保存模板'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
