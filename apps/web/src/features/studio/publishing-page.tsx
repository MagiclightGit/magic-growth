import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { canWrite } from '@guangmo/contracts';
import { PageHeading } from '@/components/page-state';
import { Button } from '@/components/ui/button';
import { useProducts } from '@/features/products/product-context';
import { memberQuery } from '@/lib/queries';
import { SocialPublishingPanel } from './social-publishing-panel';

const views = [
  ['accounts', '平台账号'],
  ['queue', '发布队列'],
  ['history', '发布记录'],
  ['failed', '失败重试'],
] as const;
export default function PublishingPage() {
  const { product } = useProducts();
  const member = useQuery(memberQuery);
  const writable = canWrite(member.data?.role ?? 'viewer');
  const [view, setView] = useState<(typeof views)[number][0]>('accounts');
  return (
    <>
      <PageHeading
        title="发布中心"
        description="管理当前产品的社媒账号和发布任务。选择视频后可立即发布或定时发布。"
        action={
          product && writable ? (
            <Button size="sm" asChild>
              <Link to={`/studio/videos?product=${product}`}>去视频库选片</Link>
            </Button>
          ) : undefined
        }
      />
      {!product ? (
        <p className="rounded-lg border bg-card p-4 text-sm">
          请先在顶部选择一个产品。
        </p>
      ) : (
        <>
          <div className="flex overflow-x-auto rounded-lg border bg-card px-2">
            {views.map(([key, label]) => (
              <button
                key={key}
                aria-pressed={key === view}
                className={`shrink-0 border-b-2 px-2 py-2 text-sm sm:px-4 ${key === view ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                onClick={() => setView(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <SocialPublishingPanel
            key={product}
            product={product}
            writable={writable}
            view={view}
          />
        </>
      )}
    </>
  );
}
