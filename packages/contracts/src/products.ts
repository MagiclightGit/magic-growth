import { z } from 'zod';
export const productId = z
  .string()
  .trim()
  .min(1, '请填写产品标识')
  .max(64, '产品标识不能超过 64 个字符')
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9_-]*$/,
    '产品标识仅支持字母、数字、下划线和连字符',
  )
  .refine((value) => value !== 'all', '该产品标识为保留值');
export const productInput = z.object({
  id: productId,
  name: z
    .string()
    .trim()
    .min(1, '请填写产品名称')
    .max(80, '产品名称不能超过 80 个字符'),
  description: z.string().trim().max(2000).default(''),
  researchSubject: z.string().trim().max(300).default(''),
  targetUsers: z.string().trim().max(300).default(''),
  primaryMarkets: z.string().trim().max(200).default(''),
  exampleQuestions: z
    .array(z.string().trim().min(1).max(300))
    .max(5)
    .default([]),
  competitorFocusExample: z.string().trim().max(500).default(''),
});
export const productUpdate = productInput
  .omit({ id: true })
  .partial()
  .extend({ archived: z.boolean().optional() });
export const productGrants = z.object({
  productIds: z.array(productId).max(100),
  revision: z.number().int().min(0),
});
export interface Product {
  id: string;
  name: string;
  description: string;
  researchSubject?: string;
  targetUsers?: string;
  primaryMarkets?: string;
  exampleQuestions?: string[];
  competitorFocusExample?: string;
  archived: boolean;
}

export function isProductContextIncomplete(
  product?: Pick<
    Product,
    'description' | 'researchSubject' | 'targetUsers' | 'primaryMarkets'
  > | null,
) {
  if (!product) return false;
  return (
    !product.description?.trim() &&
    !product.researchSubject?.trim() &&
    !product.targetUsers?.trim()
  );
}

export function buildProductResearchContext(
  product?: Pick<
    Product,
    | 'id'
    | 'name'
    | 'description'
    | 'researchSubject'
    | 'targetUsers'
    | 'primaryMarkets'
  > | null,
) {
  if (!product) return '';
  const parts = [`所属产品：${product.name}（${product.id}）`];
  if (product.description?.trim())
    parts.push(`产品简介：${product.description.trim()}`);
  if (product.researchSubject?.trim())
    parts.push(`研究对象：${product.researchSubject.trim()}`);
  if (product.targetUsers?.trim())
    parts.push(`目标用户：${product.targetUsers.trim()}`);
  if (product.primaryMarkets?.trim())
    parts.push(`主要市场：${product.primaryMarkets.trim()}`);
  if (parts.length === 1) {
    parts.push(
      '产品背景：暂未配置（请基于公开信息核查，不要假设其他产品场景）',
    );
  }
  return parts.join('。');
}

export function productResearchPlaceholder(
  product?: Pick<
    Product,
    | 'name'
    | 'researchSubject'
    | 'targetUsers'
    | 'primaryMarkets'
    | 'exampleQuestions'
  > | null,
) {
  if (!product) {
    return '例如：针对当前所选产品的目标用户、主要竞品定价或近期功能变化进行核查，并附来源链接。';
  }
  const firstExample = product.exampleQuestions?.find((item) => item.trim());
  if (firstExample) return `例如：${firstExample.trim()}`;
  const market = product.primaryMarkets?.trim() || '目标市场';
  const audience = product.targetUsers?.trim();
  const subject = product.researchSubject?.trim();
  if (audience && subject) {
    return `例如：核查 ${market} 的 ${audience} 对 ${subject} 的核心痛点与竞品方案对比，附可核验来源。`;
  }
  if (audience) {
    return `例如：调研 ${market} 的 ${audience} 近期常用工具、付费意愿与竞品动态，附来源链接。`;
  }
  if (subject) {
    return `例如：核查「${product.name}」在 ${subject} 方向的最新市场变化、竞品定价与用户反馈。`;
  }
  return `例如：核查「${product.name}」在 ${market} 的竞品功能、定价方案与公开用户反馈，并附来源链接。`;
}

export function productCompetitorFocusPlaceholder(
  product?: Pick<
    Product,
    | 'name'
    | 'researchSubject'
    | 'targetUsers'
    | 'primaryMarkets'
    | 'competitorFocusExample'
  > | null,
) {
  if (!product) {
    return '例如：核心产品功能、套餐与定价调整、落地页卖点及公开用户评价';
  }
  if (product.competitorFocusExample?.trim()) {
    return `例如：${product.competitorFocusExample.trim()}`;
  }
  const parts = [
    product.researchSubject?.trim() || `${product.name} 核心功能与版本更新`,
    '公开定价与套餐调整',
    product.targetUsers?.trim()
      ? `${product.targetUsers.trim()} 反馈与获客创意`
      : '落地页卖点与公开用户反馈',
  ];
  return `例如：${parts.join('、')}`;
}

export function productOpportunityGoalPlaceholder(
  product?: Pick<
    Product,
    'name' | 'targetUsers' | 'primaryMarkets' | 'researchSubject'
  > | null,
) {
  if (!product) return '例如：验证当前产品目标市场的获客选题或转化优化方向';
  const audience = product.targetUsers?.trim() || `${product.name} 目标用户`;
  const market = product.primaryMarkets?.trim();
  return `例如：验证${market ? ` ${market} ` : ''}${audience}的获客选题或产品转化机会`;
}
