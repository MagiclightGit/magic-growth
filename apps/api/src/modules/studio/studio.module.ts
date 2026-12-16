import { Module } from '@nestjs/common';
import { MagicLightService } from './magiclight.service.js';
import { StudioCloneService } from './studio-clone.service.js';
import { StudioController } from './studio.controller.js';
import { StudioIdeasService } from './studio-ideas.service.js';
import { StudioRulesService } from './studio-rules.service.js';
import { StudioTemplatesService } from './studio-templates.service.js';
import { StudioVideosService } from './studio-videos.service.js';
import { SocialPublishingService } from './social-publishing.service.js';

@Module({
  controllers: [StudioController],
  providers: [
    MagicLightService,
    StudioCloneService,
    StudioRulesService,
    StudioTemplatesService,
    StudioIdeasService,
    StudioVideosService,
    SocialPublishingService,
  ],
})
export class StudioModule {}
