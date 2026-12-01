import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import {
  creatorCsv,
  creatorEngagementInput,
  discoveryBriefInput,
  discoveryRuleInput,
  discoveryRuleUpdate,
  replyCategory,
  creatorInput,
  outreachFollowupInput,
  outreachSendInput,
  productId,
  youtubeImportInput,
  youtubeSearchInput,
} from '@guangmo/contracts';
import { z } from 'zod';
import { Roles, type AuthRequest } from '../auth/auth.guard.js';
import { ProductAccess } from '../products/product-access.service.js';
import { parse } from '../../platform/validation.js';
import { CreatorsService } from './creators.service.js';
import { MailService } from './mail.service.js';
import { YouTubeService } from './youtube.service.js';
import { DiscoveryService } from './discovery.service.js';

@Controller('outreach')
class OutreachController {
  constructor(
    @Inject(ProductAccess) private readonly access: ProductAccess,
    @Inject(CreatorsService) private readonly creators: CreatorsService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(YouTubeService) private readonly youtube: YouTubeService,
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
  ) {}

  private async require(raw: string, write = false) {
    const product = parse(productId, raw);
    await this.access.require(product, write);
    return product;
  }

  @Get('mailbox') mailbox(@Req() req: AuthRequest) {
    return this.mail.mailbox(req.member.role !== 'viewer');
  }

  @Post('mailbox/pause') @Roles('admin') pause(@Body() body: unknown) {
    return this.mail.pause(
      parse(z.object({ paused: z.boolean() }), body).paused,
    );
  }

  @Get(':product/creators') async list(
    @Param('product') raw: string,
    @Query() query: unknown,
  ) {
    const product = await this.require(raw);
    return this.creators.list(
      product,
      parse(
        z.object({
          before: z.uuid().optional(),
          q: z.string().trim().max(160).optional(),
          contact: z.enum(['available', 'missing']).optional(),
        }),
        query,
      ),
    );
  }

  @Get(':product/discovery') async discoveryList(
    @Param('product') raw: string,
  ) {
    return this.discovery.list(await this.require(raw));
  }

  @Post(':product/discovery/propose')
  @Roles('admin', 'operator')
  async proposeRule(@Param('product') raw: string, @Body() body: unknown) {
    await this.require(raw, true);
    return this.discovery.propose(
      parse(z.object({ brief: discoveryBriefInput }), body).brief,
    );
  }

  @Post(':product/discovery/rules')
  @Roles('admin', 'operator')
  async createRule(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.discovery.create(
      await this.require(raw, true),
      req.member.id,
      parse(discoveryRuleInput, body),
    );
  }

  @Patch(':product/discovery/rules/:id')
  @Roles('admin', 'operator')
  async updateRule(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    const { revision, ...settings } = parse(discoveryRuleUpdate, body);
    return this.discovery.update(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
      settings,
      revision,
    );
  }

  @Post(':product/discovery/rules/:id/run')
  @Roles('admin', 'operator')
  async runRule(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    const { key } = parse(z.object({ key: z.uuid() }), body);
    return this.discovery.enqueue(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
      key,
    );
  }

  @Post(':product/creators') @Roles('admin', 'operator') async create(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.creators.create(
      await this.require(raw, true),
      req.member.id,
      parse(creatorInput, body),
    );
  }

  @Get(':product/creators-export')
  @Roles('admin', 'operator')
  async exportCreators(@Param('product') raw: string, @Req() req: AuthRequest) {
    const csv = await this.creators.export(
      await this.require(raw),
      req.member.id,
    );
    return new StreamableFile(Buffer.from(csv), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="creators.csv"',
    });
  }

  @Get(':product/creators/:id') async detail(
    @Param('product') raw: string,
    @Param('id') id: string,
  ) {
    return this.mail.list(await this.require(raw), parse(z.uuid(), id));
  }

  @Get(':product/today') async today(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
  ) {
    return this.mail.today(await this.require(raw), req.member.id);
  }

  @Get(':product/inbox') async inbox(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Query() query: unknown,
  ) {
    const { before, view } = parse(
      z.object({
        before: z.uuid().optional(),
        view: z.literal('decisions').optional(),
      }),
      query,
    );
    return this.mail.inbox(
      await this.require(raw),
      before,
      view === 'decisions' ? req.member.id : undefined,
    );
  }

  @Patch(':product/inbox/:id')
  @Roles('admin', 'operator')
  async reviewReply(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    const { category } = parse(
      z.object({ category: replyCategory.optional() }).strict(),
      body,
    );
    return this.mail.reviewReply(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
      category,
    );
  }

  @Get(':product/creators/:id/public-contacts')
  @Roles('admin', 'operator')
  async publicContacts(@Param('product') raw: string, @Param('id') id: string) {
    const product = await this.require(raw, true);
    return this.youtube.contacts(
      await this.creators.youtubeChannel(product, parse(z.uuid(), id)),
    );
  }

  @Post(':product/creators/:id/contact-verification')
  @Roles('admin', 'operator')
  async verifyContact(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
  ) {
    return this.creators.verifyContact(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
    );
  }

  @Patch(':product/creators/:id/engagement')
  @Roles('admin', 'operator')
  async saveEngagement(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.creators.saveEngagement(
      await this.require(raw, true),
      parse(z.uuid(), id),
      parse(creatorEngagementInput, body),
    );
  }

  @Get(':product/youtube') @Roles('admin', 'operator') async searchYouTube(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Query('q') query: unknown,
  ) {
    return this.youtube.search(
      await this.require(raw, true),
      req.member.id,
      parse(youtubeSearchInput, query),
    );
  }

  @Post(':product/youtube') @Roles('admin', 'operator') async importYouTube(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    const product = await this.require(raw, true);
    const candidate = this.youtube.verify(
      product,
      req.member.id,
      parse(youtubeImportInput, body).token,
    );
    return this.creators.create(
      product,
      req.member.id,
      {
        link: `https://www.youtube.com/channel/${candidate.source.channelId}`,
        name: candidate.name,
        email: '',
      },
      candidate.source,
    );
  }

  @Get(':product/batches/:id') async batch(
    @Param('product') raw: string,
    @Param('id') id: string,
  ) {
    const [batch] = await this.creators.batch(
      await this.require(raw),
      parse(z.uuid(), id),
    );
    if (!batch) throw new NotFoundException('导入批次不存在');
    return batch;
  }

  @Post(':product/batches/preview') @Roles('admin', 'operator') async preview(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.creators.import(
      await this.require(raw, true),
      req.member.id,
      parse(creatorCsv, body),
      true,
    );
  }

  @Post(':product/batches') @Roles('admin', 'operator') async import(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.creators.import(
      await this.require(raw, true),
      req.member.id,
      parse(creatorCsv, body),
      false,
    );
  }

  @Post(':product/messages') @Roles('admin', 'operator') async send(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    const input = parse(outreachSendInput, body);
    if (input.followupPlan && req.member.role !== 'admin')
      throw new ForbiddenException('仅管理员可以启用自动跟进');
    return this.mail.enqueue(
      await this.require(raw, true),
      req.member.id,
      input,
    );
  }

  @Post(':product/messages/:id/followup')
  @Roles('admin', 'operator')
  async followup(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.mail.followup(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
      parse(outreachFollowupInput, body),
    );
  }

  @Post(':product/messages/:id/unsubscribe')
  @Roles('admin', 'operator')
  async unsubscribe(@Param('product') raw: string, @Param('id') id: string) {
    return this.mail.unsubscribe(
      await this.require(raw, true),
      parse(z.uuid(), id),
    );
  }

  @Post(':product/messages/:id/stop-followups')
  @Roles('admin')
  async stopFollowups(@Param('product') raw: string, @Param('id') id: string) {
    return this.mail.stopFollowups(
      await this.require(raw, true),
      parse(z.uuid(), id),
    );
  }

  @Post(':product/messages/:id/retry') @Roles('admin') async retry(
    @Param('product') raw: string,
    @Param('id') id: string,
  ) {
    return this.mail.retry(await this.require(raw, true), parse(z.uuid(), id));
  }
}

@Module({
  controllers: [OutreachController],
  providers: [CreatorsService, MailService, YouTubeService, DiscoveryService],
})
export class OutreachModule {}
