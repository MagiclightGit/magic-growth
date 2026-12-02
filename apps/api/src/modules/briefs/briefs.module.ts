import { Controller, Get, Inject, Module } from '@nestjs/common';
import { desc, inArray } from 'drizzle-orm';
import { collection, dailyBriefs } from '@guangmo/database';
import { deriveBriefCollectionStatus } from '@guangmo/contracts';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';

@Controller('briefs')
class BriefsController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
  ) {}

  @Get()
  async list() {
    const rows = await this.database.db
      .select()
      .from(dailyBriefs)
      .where(this.access.condition(dailyBriefs.product))
      .orderBy(desc(dailyBriefs.businessDate), dailyBriefs.product)
      .limit(60);
    const productIds = [...new Set(rows.map((row) => row.product))];
    const sources = productIds.length
      ? await this.database.db
          .select({
            product: collection.feedSources.product,
            enabled: collection.feedSources.enabled,
          })
          .from(collection.feedSources)
          .where(inArray(collection.feedSources.product, productIds))
      : [];
    return rows.map(({ content, ...row }) => {
      const productSources = sources.filter(
        (source) => source.product === row.product,
      );
      const totalSourceCount =
        content.totalSourceCount ?? productSources.length;
      const enabledSourceCount =
        content.enabledSourceCount ??
        productSources.filter((source) => source.enabled).length;
      return {
        ...row,
        ...content,
        totalSourceCount,
        enabledSourceCount,
        collectionStatus: deriveBriefCollectionStatus(content),
        socialCoverageNote:
          content.socialCoverageNote ??
          '社媒渠道暂未自动接入，仅覆盖已人工导入并核验的社媒线索。',
      };
    });
  }
}

@Module({ controllers: [BriefsController] })
export class BriefsModule {}
