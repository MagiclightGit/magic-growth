import {
  Body,
  Controller,
  Delete,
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
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import {
  creatorBulkProfileUpdateInput,
  creatorCsv,
  creatorEngagementInput,
  creatorOutreachStatus,
  creatorProfileUpdateInput,
  discoveryBriefInput,
  discoveryRuleInput,
  discoveryRuleUpdate,
  gmailMailboxCreateInput,
  gmailMailboxReplaceInput,
  gmailMailboxUpdateInput,
  replyCategory,
  riskResolutionInput,
  creatorInput,
  magicTattooTemplateId,
  outreachBatchSendInput,
  personalTemplateInput,
  outreachEmail,
  outreachFollowupInput,
  outreachReplySendInput,
  outreachSendInput,
  productId,
  youtubeImportInput,
  youtubeSearchInput,
} from '@guangmo/contracts';
import { z } from 'zod';
import { Roles, type AuthRequest } from '../auth/auth.guard.js';
import { AuthService } from '../auth/auth.service.js';
import { ProductAccess } from '../products/product-access.service.js';
import { parse } from '../../platform/validation.js';
import { CreatorsService } from './creators.service.js';
import { MailService } from './mail.service.js';
import { YouTubeService } from './youtube.service.js';
import { DiscoveryService } from './discovery.service.js';
import { MessageEventsService } from './message-events.service.js';
import { env } from '../../config/env.js';
import {
  GmailOAuthService,
  gmailOAuthCookie,
  gmailOAuthLifetime,
  gmailOAuthPath,
  gmailOAuthStartInput,
} from './gmail-oauth.service.js';

@Controller('outreach')
class OutreachController {
  constructor(
    @Inject(ProductAccess) private readonly access: ProductAccess,
    @Inject(CreatorsService) private readonly creators: CreatorsService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(YouTubeService) private readonly youtube: YouTubeService,
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(MessageEventsService)
    private readonly messageEvents: MessageEventsService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(GmailOAuthService) private readonly gmailOAuth: GmailOAuthService,
  ) {}

  private async require(raw: string, write = false) {
    const product = parse(productId, raw);
    await this.access.require(product, write);
    return product;
  }

  @Get('mailbox') mailbox(@Req() req: AuthRequest) {
    return this.mail.mailbox(req.member.role !== 'viewer');
  }

  @Get(':product/message-events')
  async streamMessageEvents(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Res() res: Response,
  ) {
    const product = await this.require(raw);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.flushHeaders();
    const subscription = this.messageEvents.events.subscribe({
      next: (changedProduct) => {
        if (changedProduct === null || changedProduct === product) {
          if (!res.write('event: messages-changed\ndata: {}\n\n')) res.end();
        }
      },
      complete: () => res.end(),
    });
    const heartbeat = setInterval(() => {
      void this.auth.auth.api
        .getSession({ headers: fromNodeHeaders(req.headers) })
        .then(async (session) => {
          if (!session || session.user.disabled) {
            res.end();
            return;
          }
          await this.access.require(product);
          if (!res.writableEnded && !res.write(': heartbeat\n\n')) res.end();
        })
        .catch(() => res.end());
    }, 25000);
    const cleanup = () => {
      clearInterval(heartbeat);
      subscription.unsubscribe();
    };
    res.once('close', cleanup);
    res.once('finish', cleanup);
  }

  @Post('mailbox/pause') @Roles('admin') pause(@Body() body: unknown) {
    const input = parse(
      z.object({
        paused: z.boolean(),
        address: outreachEmail.optional(),
      }),
      body,
    );
    return this.mail.pause(input.paused, input.address);
  }

  @Post('mailboxes/gmail')
  @Roles('admin')
  createGmailMailbox(@Body() body: unknown) {
    return this.mail.createGmailMailbox(parse(gmailMailboxCreateInput, body));
  }

  @Post('mailboxes/gmail/oauth')
  @Roles('admin')
  async startGmailOAuth(
    @Req() req: AuthRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (req.get('origin') !== new URL(env.WEB_ORIGIN).origin)
      throw new ForbiddenException('请从中台页面发起 Google 授权');
    const input = parse(gmailOAuthStartInput, body);
    await this.require(input.product, true);
    const { url, cookie } = this.gmailOAuth.start(input, req.member.id);
    res.cookie(gmailOAuthCookie, cookie, {
      httpOnly: true,
      secure: env.WEB_ORIGIN.startsWith('https:'),
      sameSite: 'lax',
      path: gmailOAuthPath,
      maxAge: gmailOAuthLifetime,
    });
    return { url };
  }

  @Get('mailboxes/gmail/oauth/callback')
  @Roles('admin')
  async finishGmailOAuth(@Req() req: AuthRequest, @Res() res: Response) {
    const cookie = req.headers.cookie
      ?.split(/;\s*/)
      .find((part) => part.startsWith(gmailOAuthCookie + '='))
      ?.slice(gmailOAuthCookie.length + 1);
    const input = this.gmailOAuth.read(cookie, req.query.state, req.member.id);
    res.clearCookie(gmailOAuthCookie, {
      httpOnly: true,
      secure: env.WEB_ORIGIN.startsWith('https:'),
      sameSite: 'lax',
      path: gmailOAuthPath,
    });
    res.setHeader('Cache-Control', 'no-store');
    const target = new URL('/outreach', env.WEB_ORIGIN);
    let result = 'expired';
    if (input) {
      target.searchParams.set('product', input.product);
      result = 'denied';
      if (typeof req.query.code === 'string') {
        try {
          await this.require(input.product, true);
          result = await this.gmailOAuth.connect(input, req.query.code);
        } catch {
          result = 'failed';
        }
      }
    }
    target.searchParams.set('gmailOAuth', result);
    res.redirect(303, target.href);
  }

  @Patch('mailboxes/gmail/:address')
  @Roles('admin')
  updateGmailMailbox(@Param('address') address: string, @Body() body: unknown) {
    return this.mail.updateGmailMailbox(
      parse(outreachEmail, address),
      parse(gmailMailboxUpdateInput, body),
    );
  }

  @Post('mailboxes/gmail/:address/replace')
  @Roles('admin')
  replaceGmailMailbox(
    @Param('address') address: string,
    @Body() body: unknown,
  ) {
    return this.mail.replaceGmailMailbox(
      parse(outreachEmail, address),
      parse(gmailMailboxReplaceInput, body),
    );
  }

  @Delete('mailboxes/gmail/:address')
  @Roles('admin')
  removeGmailMailbox(
    @Param('address') address: string,
    @Query('migrateQueued') migrateQueued?: string,
  ) {
    return this.mail.removeGmailMailbox(
      parse(outreachEmail, address),
      migrateQueued !== 'false',
    );
  }

  @Get(':product/creators/summary') async creatorSummary(
    @Param('product') raw: string,
  ) {
    return this.creators.summary(await this.require(raw));
  }

  @Get(':product/creators/ready-ids')
  @Roles('admin', 'operator')
  async readyCreatorIds(
    @Param('product') raw: string,
    @Query() query: unknown,
  ) {
    const product = await this.require(raw, true);
    return this.creators.readyIds(
      product,
      parse(
        z.object({
          q: z.string().trim().max(160).optional(),
          country: z.string().trim().max(20).optional(),
          creatorType: z.string().trim().max(40).optional(),
        }),
        query,
      ),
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
          outreachStatus: creatorOutreachStatus.optional(),
          country: z.string().trim().max(20).optional(),
          creatorType: z.string().trim().max(40).optional(),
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

  @Delete(':product/creators/:id')
  @Roles('admin', 'operator')
  async deleteCreator(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
  ) {
    return this.creators.remove(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
    );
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

  @Get(':product/attachments/:id')
  async attachment(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Query('preview') preview: string | undefined,
    @Res() res: Response,
  ) {
    const file = await this.mail.attachment(
      await this.require(raw),
      parse(z.uuid(), id),
    );
    const image = preview === '1' && file.imageType;
    res
      .set({
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Type': image || 'application/octet-stream',
        'Content-Disposition': `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.filename).replaceAll("'", '%27')}`,
      })
      .send(file.content);
  }
  @Get(':product/inbox/:id')
  async replyPreview(@Param('product') raw: string, @Param('id') id: string) {
    return this.mail.replyPreview(await this.require(raw), parse(z.uuid(), id));
  }

  @Get(':product/sent-mail/:id')
  async sentMailPreview(
    @Param('product') raw: string,
    @Param('id') id: string,
  ) {
    return this.mail.sentMailPreview(
      await this.require(raw),
      parse(z.uuid(), id),
    );
  }

  @Post(':product/inbox/:id/resolve')
  @Roles('admin', 'operator')
  async resolveRisk(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.mail.resolveRisk(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member,
      parse(riskResolutionInput, body),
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

  @Post(':product/inbox/:id/sync-attachments')
  @Roles('admin', 'operator')
  async syncAttachments(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
  ) {
    return this.mail.syncAttachments(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
    );
  }

  @Post(':product/inbox/:id/reply')
  @Roles('admin', 'operator')
  async sendReply(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.mail.replyToInbox(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
      parse(outreachReplySendInput, body),
    );
  }

  @Post(':product/creators/enrich-emails')
  @Roles('admin', 'operator')
  async enrichEmails(@Param('product') raw: string, @Body() body: unknown) {
    const product = await this.require(raw, true);
    const options = parse(
      z.object({
        limit: z.number().int().min(1).max(30).default(15),
        offset: z.number().int().min(0).max(5000).default(0),
      }),
      body ?? {},
    );
    return this.creators.enrichMissingEmails(product, options);
  }

  @Post(':product/creators/enrich-profiles')
  @Roles('admin', 'operator')
  async enrichProfiles(@Param('product') raw: string) {
    return this.creators.enrichProfiles(await this.require(raw, true));
  }

  @Post(':product/creators/bulk-profile')
  @Roles('admin', 'operator')
  async bulkUpdateProfile(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.creators.bulkUpdateProfile(
      await this.require(raw, true),
      req.member.id,
      parse(creatorBulkProfileUpdateInput, body),
    );
  }

  @Patch(':product/creators/:id/profile')
  @Roles('admin', 'operator')
  async updateProfile(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.creators.updateProfile(
      await this.require(raw, true),
      parse(z.uuid(), id),
      parse(creatorProfileUpdateInput, body),
    );
  }

  @Get(':product/creators/:id/public-contacts')
  @Roles('admin', 'operator')
  async publicContacts(@Param('product') raw: string, @Param('id') id: string) {
    const product = await this.require(raw, true);
    const source = await this.creators.youtubeSource(
      product,
      parse(z.uuid(), id),
    );
    return this.youtube.contacts(source.channelId, source.videoId);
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
        email: candidate.contact?.email ?? '',
        country: candidate.country ?? candidate.source.country ?? undefined,
        creatorType: candidate.creatorType ?? undefined,
      },
      candidate.source,
      candidate.contact?.source,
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

  @Get(':product/my-template')
  @Roles('admin', 'operator')
  async personalTemplate(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
  ) {
    return this.mail.personalTemplate(
      await this.require(raw, true),
      req.member.id,
    );
  }

  @Post(':product/my-template')
  @Roles('admin', 'operator')
  async savePersonalTemplate(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.mail.savePersonalTemplate(
      await this.require(raw, true),
      req.member.id,
      parse(personalTemplateInput, body),
    );
  }

  @Get(':product/mail-templates')
  async listTemplates(@Param('product') raw: string, @Query() query: unknown) {
    const product = await this.require(raw);
    const { creatorId, key } = parse(
      z.object({
        creatorId: z.uuid().optional(),
        key: z.uuid().optional(),
      }),
      query,
    );
    return this.mail.listTemplates(product, creatorId, key);
  }

  @Get(':product/creators/:id/mail-template')
  @Roles('admin', 'operator')
  async previewTemplate(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    const { key, templateId } = parse(
      z.object({
        key: z.uuid(),
        templateId: magicTattooTemplateId.optional(),
      }),
      query,
    );
    return this.mail.previewTemplate(
      await this.require(raw, true),
      parse(z.uuid(), id),
      key,
      templateId,
    );
  }

  @Post(':product/messages/batch')
  @Roles('admin', 'operator')
  async sendBatch(
    @Param('product') raw: string,
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    const input = parse(outreachBatchSendInput, body);
    if (input.followupPlan && req.member.role !== 'admin')
      throw new ForbiddenException('仅管理员可以启用自动跟进');
    return this.mail.enqueueBatch(
      await this.require(raw, true),
      req.member.id,
      input,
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

  @Post(':product/messages/:id/cancel')
  @Roles('admin', 'operator')
  async cancelMessage(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
  ) {
    return this.mail.cancel(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
    );
  }

  @Post(':product/messages/:id/send-now')
  @Roles('admin', 'operator')
  async sendMessageNow(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
  ) {
    return this.mail.sendNow(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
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

  @Post(':product/messages/:id/revoke-unsubscribe')
  @Roles('admin')
  async revokeUnsubscribe(
    @Param('product') raw: string,
    @Param('id') id: string,
    @Req() req: AuthRequest,
  ) {
    return this.mail.revokeUnsubscribe(
      await this.require(raw, true),
      parse(z.uuid(), id),
      req.member.id,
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
  providers: [
    CreatorsService,
    MailService,
    YouTubeService,
    DiscoveryService,
    MessageEventsService,
    GmailOAuthService,
  ],
})
export class OutreachModule {}
