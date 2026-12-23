import { Module } from '@nestjs/common';
import { LandingPageController } from './landing-page.controller';
import { LandingPageService } from './landing-page.service';
import { PublicDiscoveryController } from './public-discovery.controller';
import { PublicDiscoveryService } from './public-discovery.service';

@Module({
  controllers: [LandingPageController, PublicDiscoveryController],
  providers: [LandingPageService, PublicDiscoveryService],
})
export class LandingPageModule {}
