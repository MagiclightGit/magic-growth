import { Module } from '@nestjs/common';
import { StudioController } from './studio.controller.js';
import { StudioIdeasService } from './studio-ideas.service.js';
import { StudioRulesService } from './studio-rules.service.js';
import { StudioTemplatesService } from './studio-templates.service.js';
import { StudioVideosService } from './studio-videos.service.js';

@Module({
  controllers: [StudioController],
  providers: [
    StudioRulesService,
    StudioTemplatesService,
    StudioIdeasService,
    StudioVideosService,
  ],
})
export class StudioModule {}
