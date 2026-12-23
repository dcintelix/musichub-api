import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PublicDiscoveryService } from './public-discovery.service';

@ApiTags('public')
@Controller('public')
export class PublicDiscoveryController {
  constructor(private readonly discovery: PublicDiscoveryService) {}

  @Get('musicians')
  listMusicians(
    @Query('search') search?: string,
    @Query('location') location?: string,
    @Query('instrument') instrument?: string,
  ) {
    return this.discovery.listMusicians({ search, location, instrument });
  }

  @Get('musicians/:username')
  getMusician(@Param('username') username: string) {
    return this.discovery.getMusician(username);
  }

  @Get('opportunities')
  listOpportunities(@Query('search') search?: string, @Query('location') location?: string) {
    return this.discovery.listOpportunities({ search, location });
  }

  @Get('opportunities/:id')
  getOpportunity(@Param('id') id: string) {
    return this.discovery.getOpportunity(id);
  }

  @Get('organizations')
  listOrganizations(@Query('search') search?: string, @Query('location') location?: string) {
    return this.discovery.listOrganizations({ search, location });
  }

  @Get('organizations/:id')
  getOrganization(@Param('id') id: string) {
    return this.discovery.getOrganization(id);
  }

  @Get('groups')
  listGroups(@Query('search') search?: string) {
    return this.discovery.listGroups(search);
  }

  @Get('groups/:id')
  getGroup(@Param('id') id: string) {
    return this.discovery.getGroup(id);
  }
}
