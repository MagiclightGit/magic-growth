import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Module,
  Param,
  Patch,
  Post,
  Req,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  feedSourceInput,
  productId,
  trendsSourceInput,
  trendsSourceRevision,
  trendsSourceUpdate,
} from '@guangmo/contracts';
import { parse } from '../../platform/validation.js';
import { Roles, type AuthRequest } from '../auth/auth.guard.js';
import { SourcesService } from './sources.service.js';

@Controller('sources')
class SourcesController {
  constructor(
    @Inject(SourcesService) private readonly service: SourcesService,
  ) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Get('trends')
  trends(@Query('product') product: string) {
    return this.service.trends(parse(productId, product));
  }

  @Post('trends')
  @Roles('admin')
  createTrends(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.service.createTrends(
      parse(trendsSourceInput, body),
      req.member.id,
    );
  }

  @Patch('trends/:id')
  @Roles('admin')
  editTrends(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    const input = parse(trendsSourceUpdate, body);
    return this.service.changeTrends(
      parse(z.uuid(), id),
      input.revision,
      req.member.id,
      input,
    );
  }

  @Delete('trends/:id')
  @Roles('admin')
  deleteTrends(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    return this.service.changeTrends(
      parse(z.uuid(), id),
      parse(trendsSourceRevision, body).revision,
      req.member.id,
    );
  }

  @Get(':id/runs')
  history(@Param('id') id: string) {
    return this.service.history(parse(z.uuid(), id));
  }

  @Post()
  @Roles('admin')
  create(@Body() body: unknown, @Req() req: AuthRequest) {
    return this.service.create(parse(feedSourceInput, body), req.member.id);
  }

  @Patch(':id')
  @Roles('admin')
  toggle(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    const change = parse(
      z.object({ enabled: z.boolean(), revision: z.number().int().min(0) }),
      body,
    );
    return this.service.toggle(parse(z.uuid(), id), change, req.member.id);
  }

  @Post(':id/runs')
  @Roles('admin')
  collect(@Param('id') id: string, @Req() req: AuthRequest) {
    return this.service.collect(parse(z.uuid(), id), req.member.id);
  }
}

@Module({ controllers: [SourcesController], providers: [SourcesService] })
export class SourcesModule {}
