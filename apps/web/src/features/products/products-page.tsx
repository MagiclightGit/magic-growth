import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { isProductContextIncomplete, type Product } from '@guangmo/contracts';
import { useProducts } from './product-context';
import { memberQuery } from '@/lib/queries';
import { api, post } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { PageHeading, EmptyState } from '@/components/page-state';

export default function ProductsPage() {
  const { products, refresh } = useProducts();
  const member = useQuery(memberQuery);
  const admin = member.data?.role === 'admin';
  const [editing, setEditing] = useState<Product | null | undefined>(undefined);
  const save = useMutation({
    mutationFn: (body: unknown) =>
      editing
        ? api(`/products/${editing.id}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : post('/products', body),
    onSuccess: () => {
      setEditing(undefined);
      refresh();
      toast.success('产品已保存');
    },
    onError: (e) => toast.error(e.message),
  });
  const archive = useMutation({
    mutationFn: (p: Product) =>
      api(`/products/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: !p.archived }),
      }),
    onSuccess: () => {
      refresh();
      toast.success('产品状态已更新');
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <>
      <PageHeading
        title="产品目录"
        description={
          admin
            ? '管理团队产品、研究背景与示例问题，并在团队成员中分配访问权限。'
            : '你有权访问的产品及对应研究背景。'
        }
        action={
          admin && <Button onClick={() => setEditing(null)}>新增产品</Button>
        }
      />
      {!products.length ? (
        <EmptyState
          title="暂无可访问的产品"
          description="请联系管理员开通产品权限。"
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {products.map((p) => {
            const incomplete = isProductContextIncomplete(p);
            return (
              <Card key={p.id} className="gap-3 p-5 shadow-none">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-medium">{p.name}</h2>
                    {p.archived && <Badge variant="neutral">已归档</Badge>}
                    {!p.archived && incomplete && (
                      <Badge variant="warning">研究背景待完善</Badge>
                    )}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">{p.id}</p>
                {incomplete ? (
                  <div className="rounded-md border border-status-warning-fg/20 bg-status-warning-bg/50 px-3 py-2 text-xs text-status-warning-fg">
                    {admin
                      ? '尚未配置产品简介、研究对象与目标用户。建议尽快补齐，避免 Agent 研究缺少产品背景。'
                      : '当前产品尚未配置简介与研究背景，请联系管理员补充配置。'}
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                    {p.description || '已配置结构化研究背景'}
                  </p>
                )}
                {(p.researchSubject || p.targetUsers || p.primaryMarkets) && (
                  <dl className="grid gap-1.5 rounded-md border bg-muted/30 p-3 text-xs sm:grid-cols-2">
                    {p.researchSubject && (
                      <div>
                        <dt className="text-muted-foreground">研究对象</dt>
                        <dd className="mt-0.5 text-foreground">
                          {p.researchSubject}
                        </dd>
                      </div>
                    )}
                    {p.targetUsers && (
                      <div>
                        <dt className="text-muted-foreground">目标用户</dt>
                        <dd className="mt-0.5 text-foreground">
                          {p.targetUsers}
                        </dd>
                      </div>
                    )}
                    {p.primaryMarkets && (
                      <div>
                        <dt className="text-muted-foreground">主要市场</dt>
                        <dd className="mt-0.5 text-foreground">
                          {p.primaryMarkets}
                        </dd>
                      </div>
                    )}
                    {p.exampleQuestions && p.exampleQuestions.length > 0 && (
                      <div className="sm:col-span-2">
                        <dt className="text-muted-foreground">
                          示例问题（{p.exampleQuestions.length}）
                        </dt>
                        <dd className="mt-0.5 text-foreground">
                          {p.exampleQuestions[0]}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
                {admin && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant={incomplete ? 'default' : 'outline'}
                      onClick={() => setEditing(p)}
                    >
                      {incomplete ? '完善产品配置' : '编辑'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={archive.isPending}
                      onClick={() => archive.mutate(p)}
                    >
                      {p.archived ? '恢复产品' : '归档产品'}
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      <Dialog
        open={editing !== undefined}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
      >
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑产品' : '新增产品'}</DialogTitle>
            <DialogDescription>
              产品研究背景会随当前产品切换自动应用到 Agent 研究与竞品分析。
            </DialogDescription>
          </DialogHeader>
          <form
            key={editing?.id ?? 'new'}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const exampleQuestions = String(f.get('exampleQuestions') ?? '')
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean)
                .slice(0, 5);
              const body: Record<string, unknown> = {
                name: String(f.get('name') ?? ''),
                description: String(f.get('description') ?? ''),
                researchSubject: String(f.get('researchSubject') ?? ''),
                targetUsers: String(f.get('targetUsers') ?? ''),
                primaryMarkets: String(f.get('primaryMarkets') ?? ''),
                exampleQuestions,
                competitorFocusExample: String(
                  f.get('competitorFocusExample') ?? '',
                ),
              };
              if (!editing) body.id = String(f.get('id') ?? '');
              save.mutate(body);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="product-id">
                产品标识 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="product-id"
                name="id"
                defaultValue={editing?.id}
                disabled={!!editing}
                pattern="[A-Za-z0-9][A-Za-z0-9_-]*"
                maxLength={64}
                placeholder="例如：NewProduct"
                required
              />
              <p className="text-xs text-muted-foreground">
                创建后固定，用于关联历史记录。
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-name">
                产品名称 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="product-name"
                name="name"
                defaultValue={editing?.name}
                required
                maxLength={80}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-description">产品简介</Label>
              <Textarea
                id="product-description"
                name="description"
                defaultValue={editing?.description}
                placeholder="一句话定位、核心能力与商业模式"
                rows={3}
                maxLength={2000}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="product-subject">研究对象</Label>
                <Input
                  id="product-subject"
                  name="researchSubject"
                  defaultValue={editing?.researchSubject ?? ''}
                  placeholder="例如：AI 视频生成工具 / 纹身设计工具"
                  maxLength={300}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="product-markets">主要市场</Label>
                <Input
                  id="product-markets"
                  name="primaryMarkets"
                  defaultValue={editing?.primaryMarkets ?? ''}
                  placeholder="例如：美国、英国、欧洲"
                  maxLength={200}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-users">目标用户</Label>
              <Input
                id="product-users"
                name="targetUsers"
                defaultValue={editing?.targetUsers ?? ''}
                placeholder="例如：独立创作者、广告投手或本地服务商户"
                maxLength={300}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-examples">
                研究示例问题（每行一条，最多 5 条）
              </Label>
              <Textarea
                id="product-examples"
                name="exampleQuestions"
                defaultValue={(editing?.exampleQuestions ?? []).join('\n')}
                placeholder="在 Agent 研究页切换到本产品时展示为示例问题"
                rows={3}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-competitor-focus">竞品关注重点示例</Label>
              <Input
                id="product-competitor-focus"
                name="competitorFocusExample"
                defaultValue={editing?.competitorFocusExample ?? ''}
                placeholder="新增竞品时作为关注重点输入框示例"
                maxLength={500}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing(undefined)}
              >
                取消
              </Button>
              <Button disabled={save.isPending}>
                {save.isPending ? '保存中…' : '保存产品'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
