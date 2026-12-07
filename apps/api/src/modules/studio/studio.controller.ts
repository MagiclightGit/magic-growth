import {
  Body,
  Controller,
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
  productId,
  studioEditorialStatusSchema,
  studioEventFactUpdateInput,
  studioEventInput,
  studioIdeaInput,
  studioIdeaProduceInput,
  studioIdeaUpdateInput,
  studioObservationInput,
  studioOriginSchema,
  studioPublicationInput,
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
import { StudioRulesService } from './studio-rules.service.js';
import { StudioTemplatesService } from './studio-templates.service.js';
import { StudioIdeasService } from './studio-ideas.service.js';
import { StudioVideosService } from './studio-videos.service.js';

@Controller('studio')
export class StudioController {
  constructor(
    @Inject(StudioRulesService) private readonly rules: StudioRulesService,
    @Inject(StudioTemplatesService)
    private readonly templates: StudioTemplatesService,
    @Inject(StudioIdeasService) private readonly ideas: StudioIdeasService,
    @Inject(StudioVideosService) private readonly videos: StudioVideosService,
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

  // Videos, Revisions & Publications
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
          : parse(studioOriginSchema, origin),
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
}
