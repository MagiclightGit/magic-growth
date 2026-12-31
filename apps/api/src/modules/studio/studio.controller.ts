import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import {
  magicLightConnectionInput,
  videoRemixInput,
  tiktokImportInput,
  manualVideoInput,
  productId,
  studioCloneCreateInput,
  studioCloneGenerateInput,
  selectCloneRevisionInput,
  studioCloneUpdateScriptInput,
  studioEditorialStatusSchema,
  studioEventFactUpdateInput,
  studioEventInput,
  studioIdeaInput,
  studioIdeaProduceInput,
  studioIdeaUpdateInput,
  studioObservationInput,
  studioOriginSchema,
  studioPublicationInput,
  socialPlatform,
  socialTarget,
  socialPublish,
  studioRuleDraftInput,
  studioRuleSaveInput,
  studioTemplateInput,
  studioTemplateStatusInput,
  studioTemplateVersionInput,
  studioVideoRevisionInput,
  studioVideoStatusInput,
} from '@guangmo/contracts';
import { Public, Roles, type AuthRequest } from '../auth/auth.guard.js';
import { parse } from '../../platform/validation.js';
import { MagicLightService } from './magiclight.service.js';
import { StudioCloneService } from './studio-clone.service.js';
import { StudioRulesService } from './studio-rules.service.js';
import { StudioTemplatesService } from './studio-templates.service.js';
import { StudioIdeasService } from './studio-ideas.service.js';
import { StudioVideosService } from './studio-videos.service.js';
import { SocialPublishingService } from './social-publishing.service.js';

@Controller('studio')
export class StudioController {
  constructor(
    @Inject(MagicLightService) private readonly magicLight: MagicLightService,
    @Inject(StudioCloneService) private readonly clones: StudioCloneService,
    @Inject(StudioRulesService) private readonly rules: StudioRulesService,
    @Inject(StudioTemplatesService)
    private readonly templates: StudioTemplatesService,
    @Inject(StudioIdeasService) private readonly ideas: StudioIdeasService,
    @Inject(StudioVideosService) private readonly videos: StudioVideosService,
    @Inject(SocialPublishingService)
    private readonly social: SocialPublishingService,
  ) {}

  // Summary & Jobs
  @Get('summary')
  summary(@Query('product') product?: string) {
    return this.videos.summary(
      parse(productId.optional(), product || undefined),
    );
  }

  @Get('jobs')
  listJobs(@Query('product') product?: string) {
    return this.videos.listJobs(
      parse(productId.optional(), product || undefined),
    );
  }

  @Get('jobs/:id')
  jobDetail(@Param('id') id: string) {
    return this.videos.jobDetail(parse(z.uuid(), id));
  }

  @Post('jobs/:id/retry')
  @Roles('admin', 'operator')
  retryJob(@Param('id') id: string, @Req() req: AuthRequest) {
    return this.videos.retryJob(parse(z.uuid(), id), req.member.id);
  }

  @Get('social/accounts')
  socialAccounts(@Query('product') product?: string) {
    return this.social.accounts(parse(productId, product));
  }

  @Post('social/slots')
  @Roles('admin', 'operator')
  editSlot(@Body() body: unknown, @Req() req: AuthRequest) {
    const input = parse(
      z.strictObject({
        product: productId,
        change: z.discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('add') }),
          z.strictObject({
            kind: z.literal('select'),
            id: z.uuid(),
            platform: socialPlatform,
            previous: socialPlatform.nullable(),
          }),
          z.strictObject({
            kind: z.literal('remove'),
            id: z.uuid(),
            previous: socialPlatform.nullable(),
          }),
        ]),
      }),
      body,
    );
    return this.social.edit(input.product, req.member.id, input.change);
  }
  @Post('social/connect')
  @Roles('admin', 'operator')
  connectSocial(@Body() body: unknown, @Req() req: AuthRequest) {
    const input = parse(
      z.strictObject({
        product: productId,
        platform: socialPlatform,
        id: z.uuid(),
      }),
      body,
    );
    return this.social.connect(
      input.product,
      req.member.id,
      input.platform,
      input.id,
    );
  }

  @Post('social/disconnect')
  @Roles('admin', 'operator')
  disconnectSocial(@Body() body: unknown, @Req() req: AuthRequest) {
    const input = parse(socialTarget.extend({ product: productId }), body);
    return this.social.disconnect(input.product, input, req.member.id);
  }
  @Post('social/cancel')
  @Roles('admin', 'operator')
  cancelSocial(@Body() body: unknown, @Req() req: AuthRequest) {
    const input = parse(
      z.strictObject({ product: productId, id: z.uuid() }),
      body,
    );
    return this.social.cancel(input.product, input.id, req.member.id);
  }
  @Post('social/retry')
  @Roles('admin', 'operator')
  retrySocial(@Body() body: unknown, @Req() req: AuthRequest) {
    const input = parse(
      z.strictObject({ product: productId, id: z.uuid() }),
      body,
    );
    return this.social.retry(input.product, input.id, req.member.id);
  }
  @Get('social/jobs')
  socialJobs(@Query('product') product?: string, @Query('view') view?: string) {
    return this.social.list(
      parse(productId, product),
      parse(z.enum(['queue', 'history', 'failed']).optional(), view),
    );
  }

  @Post('videos/:id/social-publish')
  @Roles('admin', 'operator')
  publishSocial(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.social.create(
      parse(z.uuid(), id),
      parse(socialPublish, body),
      req.member.id,
    );
  }

  // Videos, Revisions & Publications
  @Post('videos/import')
  @Roles('admin', 'operator')
  importVideo(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.videos.importVideo(
      parse(manualVideoInput, body),
      req.member.id,
    );
  }

  @Post('videos/upload')
  @Roles('admin', 'operator')
  uploadPublishingMedia(
    @Query('model') model: string | undefined,
    @Query('purpose') purpose: string | undefined,
    @Query('product') product: string,
    @Query('ext') ext: string,
    @Req() req: AuthRequest,
  ) {
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body))
      throw new BadRequestException('请上传视频或封面文件');
    if (purpose === 'remix-reference')
      return this.clones.uploadRemixReference(
        parse(productId, product),
        parse(z.string().min(1).max(128), model),
        parse(z.string().max(5), ext),
        body,
      );
    return this.clones.uploadPublishingMedia(
      parse(productId, product),
      parse(
        z.enum(['mp4', 'mov', 'webm', 'm4v', 'jpg', 'jpeg', 'png', 'webp']),
        ext,
      ),
      body,
      purpose === 'remix',
    );
  }

  @Get('videos')
  listVideos(
    @Query('product') product?: string,
    @Query('status') editorialStatus?: string,
    @Query('origin') origin?: string,
  ) {
    return this.videos.list({
      product: parse(productId.optional(), product || undefined),
      editorialStatus:
        editorialStatus === 'all' || !editorialStatus
          ? undefined
          : parse(studioEditorialStatusSchema, editorialStatus),
      origin:
        origin === 'all' || !origin
          ? undefined
          : parse(studioOriginSchema.or(z.literal('ai')), origin),
    });
  }

  @Get('videos/:id')
  videoDetail(@Param('id') id: string) {
    return this.videos.detail(parse(z.uuid(), id));
  }

  @Patch('videos/:id/status')
  @Roles('admin', 'operator')
  updateVideoStatus(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.videos.updateStatus(
      parse(z.uuid(), id),
      parse(studioVideoStatusInput, body),
      req.member.id,
    );
  }

  @Post('videos/:id/revisions')
  @Roles('admin', 'operator')
  createVideoRevision(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.videos.createRevision(
      parse(z.uuid(), id),
      parse(studioVideoRevisionInput, body),
      req.member.id,
    );
  }

  @Post('videos/:id/publications')
  @Roles('admin', 'operator')
  upsertPublication(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.videos.upsertPublication(
      parse(z.uuid(), id),
      parse(studioPublicationInput, body),
      req.member.id,
    );
  }

  @Get('videos/:id/download')
  downloadVideo(
    @Param('id') id: string,
    @Query('revisionId') revisionId?: string,
  ) {
    return this.videos.downloadUrl(
      parse(z.uuid(), id),
      parse(z.uuid().optional(), revisionId || undefined),
    );
  }

  // Ideas
  @Get('ideas')
  listIdeas(
    @Query('product') product?: string,
    @Query('saved') saved?: string,
  ) {
    return this.ideas.list(
      parse(productId.optional(), product || undefined),
      saved === 'true' || saved === '1',
    );
  }

  @Post('ideas')
  @Roles('admin', 'operator')
  createIdea(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.ideas.create(parse(studioIdeaInput, body), req.member.id);
  }

  @Patch('ideas/:id')
  @Roles('admin', 'operator')
  updateIdea(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.ideas.update(
      parse(z.uuid(), id),
      parse(studioIdeaUpdateInput, body),
      req.member.id,
    );
  }

  @Post('ideas/:id/produce')
  @Roles('admin', 'operator')
  produceFromIdea(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.ideas.produce(
      parse(z.uuid(), id),
      parse(studioIdeaProduceInput, body ?? {}),
      req.member.id,
    );
  }

  @Post('ideas/:id/promote-template')
  @Roles('admin', 'operator')
  promoteIdeaToTemplate(@Param('id') id: string, @Req() req: AuthRequest) {
    return this.ideas.promoteToTemplate(parse(z.uuid(), id), req.member.id);
  }

  // Templates & Versions
  @Get('templates')
  listTemplates(@Query('product') product?: string) {
    return this.templates.list(
      parse(productId.optional(), product || undefined),
    );
  }

  @Post('templates')
  @Roles('admin', 'operator')
  createTemplate(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.templates.create(
      parse(studioTemplateInput, body),
      req.member.id,
    );
  }

  @Patch('templates/:id/status')
  @Roles('admin', 'operator')
  updateTemplateStatus(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.templates.updateStatus(
      parse(z.uuid(), id),
      parse(studioTemplateStatusInput, body),
      req.member.id,
    );
  }

  @Post('templates/:id/versions')
  @Roles('admin', 'operator')
  createTemplateVersion(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.templates.createVersion(
      parse(z.uuid(), id),
      parse(studioTemplateVersionInput, body),
      req.member.id,
    );
  }

  // Rules & Events & Observations
  @Get('rules/current')
  currentRule(@Query('product') product?: string) {
    return this.rules.currentRule(
      parse(productId.optional(), product || undefined),
    );
  }

  @Get('rules/versions')
  listRuleVersions(@Query('product') product?: string) {
    return this.rules.listVersions(
      parse(productId.optional(), product || undefined),
    );
  }

  @Post('rules/preview')
  @Roles('admin', 'operator')
  previewRule(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.rules.previewRule(
      parse(studioRuleDraftInput, body),
      req.member.id,
    );
  }

  @Post('rules/versions')
  @Roles('admin', 'operator')
  saveRuleVersion(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.rules.saveRuleVersion(
      parse(studioRuleSaveInput, body),
      req.member.id,
    );
  }

  @Get('events')
  listEvents(@Query('product') product?: string) {
    return this.rules.listEvents(
      parse(productId.optional(), product || undefined),
    );
  }

  @Post('events')
  @Roles('admin', 'operator')
  createEvent(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.rules.createEvent(parse(studioEventInput, body), req.member.id);
  }

  @Get('events/:id/observations')
  listObservations(@Param('id') id: string, @Query('product') product: string) {
    return this.rules.listObservations(
      parse(productId, product),
      parse(z.uuid(), id),
    );
  }

  @Post('events/:id/observations')
  @Roles('admin', 'operator')
  addObservation(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.rules.addObservation(
      parse(z.uuid(), id),
      parse(studioObservationInput, body),
      req.member.id,
    );
  }

  @Patch('events/:id/fact')
  @Roles('admin', 'operator')
  updateEventFact(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.rules.updateEventFact(
      parse(z.uuid(), id),
      parse(studioEventFactUpdateInput, body),
      req.member.id,
    );
  }

  // Signed External Video Provider Webhook
  @Post('webhooks/video-provider')
  @Public()
  handleWebhook(
    @Req() req: AuthRequest & { rawBody?: string },
    @Headers('x-video-signature') signature: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.videos.handleWebhook(
      req.rawBody ?? JSON.stringify(body ?? {}),
      signature,
      body ?? {},
    );
  }

  // MagicLight Dedicated Account Integration
  @Get('magiclight')
  magicLightStatus(@Query('includeConfig') includeConfig?: string) {
    return this.magicLight.getStatus(
      includeConfig === 'true' || includeConfig === '1',
    );
  }

  @Post('magiclight')
  @Roles('admin')
  configureMagicLight(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.magicLight.configure(
      parse(magicLightConnectionInput, body),
      req.member.id,
    );
  }

  @Post('magiclight/test')
  @Roles('admin')
  testMagicLight() {
    return this.magicLight.testConnection();
  }

  @Delete('magiclight')
  @Roles('admin')
  disconnectMagicLight(@Req() req: AuthRequest) {
    return this.magicLight.disconnect(req.member.id);
  }

  @Post('magiclight/upload')
  @Roles('admin', 'operator')
  uploadMagicLightMedia(
    @Query('ext') ext: string | undefined,
    @Headers('content-type') contentType: string | undefined,
    @Req() req: AuthRequest,
  ) {
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body)) {
      throw new BadRequestException('请以二进制文件流上传视频或商品图片');
    }
    return this.clones.uploadMedia({
      ext: ext || 'mp4',
      contentType: contentType || 'application/octet-stream',
      buffer: body,
    });
  }

  // Viral Video Clone Workflow (MagicLight video-clone)
  @Post('tiktok-imports')
  @Roles('admin', 'operator')
  importTikTok(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.clones.importTikTok(
      parse(tiktokImportInput, body),
      req.member.id,
    );
  }
  @Get('tiktok-imports')
  @Roles('admin', 'operator')
  listTikTok(@Query('product') product: string, @Query('id') id?: string) {
    return this.clones.listTikTok(
      parse(productId, product),
      parse(z.uuid().optional(), id),
    );
  }
  @Get('remix/config')
  @Roles('admin', 'operator')
  remixConfig(@Query('product') product: string) {
    return this.clones.remixConfig(parse(productId, product));
  }
  @Post('remix')
  @Roles('admin', 'operator')
  createRemix(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.clones.createRemix(parse(videoRemixInput, body), req.member.id);
  }
  @Post('clones/identify-product')
  @Roles('admin', 'operator')
  identifyCloneProduct(@Body() body: unknown) {
    const { imageUrl } = parse(
      z.object({ imageUrl: z.string().trim().url('商品图片地址无效') }),
      body,
    );
    return this.clones.identifyProduct(imageUrl);
  }

  @Get('clones')
  listClones(@Query('product') product?: string) {
    return this.clones.list(parse(productId.optional(), product || undefined));
  }

  @Get('clones/:id')
  cloneDetail(@Param('id') id: string, @Query('sync') sync?: string) {
    return this.clones.detail(
      parse(z.uuid(), id),
      sync === 'true' || sync === '1',
    );
  }

  @Post('clones')
  @Roles('admin', 'operator')
  createClone(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.clones.create(
      parse(studioCloneCreateInput, body),
      req.member.id,
    );
  }

  @Patch('clones/:id/script')
  @Roles('admin', 'operator')
  updateCloneScript(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.clones.updateScript(
      parse(z.uuid(), id),
      parse(studioCloneUpdateScriptInput, body),
      req.member.id,
    );
  }

  @Post('clones/:id/generate')
  @Roles('admin', 'operator')
  generateClone(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.clones.generate(
      parse(z.uuid(), id),
      parse(studioCloneGenerateInput, body ?? {}),
      req.member.id,
    );
  }

  @Post('clones/:id/select-revision')
  @Roles('admin', 'operator')
  selectCloneRevision(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.clones.selectRevision(
      parse(z.uuid(), id),
      parse(selectCloneRevisionInput, body),
      req.member.id,
    );
  }

  @Post('clones/:id/promote-template')
  @Roles('admin', 'operator')
  promoteCloneToTemplate(@Param('id') id: string, @Req() req: AuthRequest) {
    return this.clones.promoteToTemplate(parse(z.uuid(), id), req.member.id);
  }
}
