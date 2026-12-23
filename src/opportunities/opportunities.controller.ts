import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import {
  ApplicationEventType,
  MusicOpportunityType,
  OpportunityApplicationStatus,
  OpportunityCategory,
  OpportunityPaymentType,
  OpportunityVisibility,
  SkillLevel,
} from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { User } from '../users/user.entity';
import { OpportunitiesService } from './opportunities.service';

class OpportunityFieldsDto {
  @IsString()
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string;

  @IsOptional()
  @IsIn(Object.values(OpportunityCategory))
  category?: OpportunityCategory;

  @IsOptional()
  @IsIn(Object.values(MusicOpportunityType))
  musicType?: MusicOpportunityType;

  @IsOptional()
  @IsIn(Object.values(OpportunityVisibility))
  visibility?: OpportunityVisibility;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  musiciansNeeded?: number;

  @IsOptional()
  @IsIn(Object.values(SkillLevel))
  requiredExperience?: SkillLevel;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  requirements?: string;

  @IsOptional()
  @IsIn(Object.values(OpportunityPaymentType))
  paymentType?: OpportunityPaymentType;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @IsOptional()
  @IsDateString()
  eventDate?: string;

  @IsOptional()
  @IsDateString()
  startTime?: string;

  @IsOptional()
  @IsDateString()
  endTime?: string;

  @IsOptional()
  @IsDateString()
  deadline?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  budget?: number;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  requiredInstrumentIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  requiredGenreIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  requiredRoleIds?: string[];

  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

class CreateOpportunityDto extends OpportunityFieldsDto {
  @IsOptional()
  @IsIn(['Draft', 'Open'])
  status?: 'Draft' | 'Open';
}

class UpdateOpportunityDto extends PartialType(OpportunityFieldsDto) {
  @IsOptional()
  @IsIn(['Draft', 'Open', 'Paused', 'Closed', 'Filled', 'Cancelled'])
  status?: string;
}

class ReviewOpportunityDto {
  @IsIn(['Approved', 'Rejected'])
  status!: 'Approved' | 'Rejected';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

class CreateApplicationDto {
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  coverLetter?: string;
}

class UpdateApplicationDto {
  @IsIn(Object.values(OpportunityApplicationStatus))
  status!: OpportunityApplicationStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewMessage?: string;
}

class ApplicationListQueryDto {
  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  pageSize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(Object.values(OpportunityApplicationStatus))
  status?: OpportunityApplicationStatus;

  @IsOptional()
  @IsIn(['appliedAt', 'name', 'status'])
  sort?: 'appliedAt' | 'name' | 'status';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

class RecruiterNoteDto {
  @IsString()
  @MinLength(2)
  @MaxLength(5000)
  content!: string;
}

class ApplicationEventDto {
  @IsIn(Object.values(ApplicationEventType))
  type!: ApplicationEventType;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;

  @IsDateString()
  scheduledAt!: string;

  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  meetingUrl?: string;
}

class ApplicationEventResponseDto {
  @IsIn(['Accepted', 'Declined', 'RescheduleRequested'])
  status!: 'Accepted' | 'Declined' | 'RescheduleRequested';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  response?: string;
}

class InformationRequestDto {
  @IsString()
  @MinLength(5)
  @MaxLength(3000)
  question!: string;

  @IsOptional()
  @IsDateString()
  dueAt?: string;
}

class InformationResponseDto {
  @IsString()
  @MinLength(2)
  @MaxLength(5000)
  answer!: string;
}

class ApplicationOfferDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  terms?: string;

  @IsOptional()
  @IsDateString()
  eventDate?: string;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

class ApplicationOfferResponseDto {
  @IsBoolean()
  accepted!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  response?: string;
}

@ApiTags('opportunities')
@Controller('opportunities')
export class OpportunitiesController {
  constructor(private readonly opportunitiesService: OpportunitiesService) {}

  @Get()
  async list() {
    return this.opportunitiesService.list();
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async listMine(@CurrentUser() user: User) {
    return this.opportunitiesService.listManaged(user.id);
  }

  @Get('pending-review')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @ApiBearerAuth()
  @Roles('admin', 'super_admin')
  async listPendingReview() {
    return this.opportunitiesService.listPendingReview();
  }

  @Get('manage/:opportunityId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async getManaged(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
  ) {
    return this.opportunitiesService.getManagedById(user.id, opportunityId);
  }

  @Get(':opportunityId')
  async getById(@Param('opportunityId') opportunityId: string) {
    return this.opportunitiesService.getById(opportunityId);
  }

  @Get(':opportunityId/applications/me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async getMyApplication(@CurrentUser() user: User, @Param('opportunityId') opportunityId: string) {
    return this.opportunitiesService.getApplication(user.id, opportunityId);
  }

  @Get('applications/me/:applicationId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async getMyApplicationDetail(
    @CurrentUser() user: User,
    @Param('applicationId') applicationId: string,
  ) {
    return this.opportunitiesService.getMyApplicationDetail(user.id, applicationId);
  }

  @Post(':opportunityId/applications')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async apply(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Body() dto: CreateApplicationDto,
  ) {
    return this.opportunitiesService.apply(user.id, opportunityId, dto);
  }

  @Delete(':opportunityId/applications/me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async withdrawApplication(@CurrentUser() user: User, @Param('opportunityId') opportunityId: string) {
    return this.opportunitiesService.withdrawApplication(user.id, opportunityId);
  }

  @Get(':opportunityId/applications')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async listApplications(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Query() filters: ApplicationListQueryDto,
  ) {
    return this.opportunitiesService.listApplications(user.id, opportunityId, filters);
  }

  @Get(':opportunityId/applications/summary')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async applicationSummary(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
  ) {
    return this.opportunitiesService.applicationSummary(user.id, opportunityId);
  }

  @Get(':opportunityId/applications/:applicationId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async getManagedApplication(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Param('applicationId') applicationId: string,
  ) {
    return this.opportunitiesService.getManagedApplication(user.id, opportunityId, applicationId);
  }

  @Get(':opportunityId/applications/:applicationId/notes')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async listApplicationNotes(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Param('applicationId') applicationId: string,
  ) {
    return this.opportunitiesService.listApplicationNotes(user.id, opportunityId, applicationId);
  }

  @Post(':opportunityId/applications/:applicationId/notes')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async addApplicationNote(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Param('applicationId') applicationId: string,
    @Body() dto: RecruiterNoteDto,
  ) {
    return this.opportunitiesService.addApplicationNote(user.id, opportunityId, applicationId, dto.content);
  }

  @Post(':opportunityId/applications/:applicationId/events')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async scheduleApplicationEvent(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Param('applicationId') applicationId: string,
    @Body() dto: ApplicationEventDto,
  ) {
    return this.opportunitiesService.scheduleApplicationEvent(user.id, opportunityId, applicationId, dto);
  }

  @Post('applications/me/:applicationId/events/:eventId/respond')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async respondToApplicationEvent(
    @CurrentUser() user: User,
    @Param('applicationId') applicationId: string,
    @Param('eventId') eventId: string,
    @Body() dto: ApplicationEventResponseDto,
  ) {
    return this.opportunitiesService.respondToApplicationEvent(user.id, applicationId, eventId, dto.status, dto.response);
  }

  @Post(':opportunityId/applications/:applicationId/information-requests')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async requestApplicationInformation(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Param('applicationId') applicationId: string,
    @Body() dto: InformationRequestDto,
  ) {
    return this.opportunitiesService.requestApplicationInformation(user.id, opportunityId, applicationId, dto.question, dto.dueAt);
  }

  @Post('applications/me/:applicationId/information-requests/:requestId/respond')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async respondToInformationRequest(
    @CurrentUser() user: User,
    @Param('applicationId') applicationId: string,
    @Param('requestId') requestId: string,
    @Body() dto: InformationResponseDto,
  ) {
    return this.opportunitiesService.respondToInformationRequest(user.id, applicationId, requestId, dto.answer);
  }

  @Post(':opportunityId/applications/:applicationId/offers')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async makeApplicationOffer(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Param('applicationId') applicationId: string,
    @Body() dto: ApplicationOfferDto,
  ) {
    return this.opportunitiesService.makeApplicationOffer(user.id, opportunityId, applicationId, dto);
  }

  @Post('applications/me/:applicationId/offers/:offerId/respond')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async respondToApplicationOffer(
    @CurrentUser() user: User,
    @Param('applicationId') applicationId: string,
    @Param('offerId') offerId: string,
    @Body() dto: ApplicationOfferResponseDto,
  ) {
    return this.opportunitiesService.respondToApplicationOffer(user.id, applicationId, offerId, dto.accepted, dto.response);
  }

  @Patch(':opportunityId/applications/:applicationId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async updateApplication(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Param('applicationId') applicationId: string,
    @Body() dto: UpdateApplicationDto,
  ) {
    return this.opportunitiesService.updateApplication(user.id, opportunityId, applicationId, dto.status, dto.reviewMessage);
  }

  @Get('applications/me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async listMyApplications(@CurrentUser() user: User) {
    return this.opportunitiesService.listMyApplications(user.id);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async create(@CurrentUser() user: User, @Body() dto: CreateOpportunityDto) {
    return this.opportunitiesService.create(user.id, dto);
  }

  @Post(':opportunityId/submit')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async submitForReview(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
  ) {
    return this.opportunitiesService.submitForReview(user.id, opportunityId);
  }

  @Patch(':opportunityId/review')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @ApiBearerAuth()
  @Roles('admin', 'super_admin')
  async review(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Body() dto: ReviewOpportunityDto,
  ) {
    return this.opportunitiesService.review(user.id, opportunityId, dto.status, dto.notes);
  }

  @Patch(':opportunityId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async update(
    @CurrentUser() user: User,
    @Param('opportunityId') opportunityId: string,
    @Body() dto: UpdateOpportunityDto,
  ) {
    return this.opportunitiesService.update(user.id, opportunityId, dto);
  }

  @Delete(':opportunityId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async remove(@CurrentUser() user: User, @Param('opportunityId') opportunityId: string) {
    return this.opportunitiesService.remove(user.id, opportunityId);
  }
}
