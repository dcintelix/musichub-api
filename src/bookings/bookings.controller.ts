import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { User } from '../users/user.entity';
import { BookingsService } from './bookings.service';

class CreateBookingDto {
  @IsString()
  @MaxLength(160)
  eventTitle!: string;

  @IsDateString()
  eventDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  budget?: number;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  currency?: string;

  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsDateString()
  startTime?: string;

  @IsOptional()
  @IsDateString()
  endTime?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  venueName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  venueAddress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  durationMinutes?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  depositAmount?: number;

  @IsOptional()
  @IsDateString()
  paymentDueDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  transport?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  accommodation?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  technicalRequirements?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  dressCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  additionalRequirements?: string;

  @IsOptional()
  @IsDateString()
  responseDeadline?: string;
}

class CreateBookingRequestDto extends CreateBookingDto {
  @IsUUID()
  musicianId!: string;
}

class NegotiateBookingDto {
  @IsObject()
  terms!: Record<string, string | number | boolean | null>;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

class BookingMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

class CancelBookingDto {
  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  reason!: string;
}

class CancellationResponseDto {
  @IsBoolean()
  accepted!: boolean;
}

class CompletionResponseDto {
  @IsBoolean()
  accepted!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

class DisputeDto {
  @IsIn(['Payment', 'Performance', 'Cancellation', 'Terms', 'Safety', 'Other'])
  category!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(5000)
  description!: string;
}

class BookingPaymentDto {
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  method?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  transactionReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

class BookingReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  overallRating!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  professionalism?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  communication?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  punctuality?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  performanceQuality?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string;
}

class ApplicationBookingOfferDto extends CreateBookingDto {
  @IsUUID()
  applicationId!: string;
}

class UpdateBookingDto {
  @IsIn(['Accepted', 'Declined', 'Cancelled', 'Completed'])
  status!: 'Accepted' | 'Declined' | 'Cancelled' | 'Completed';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  responseMessage?: string;
}

@ApiTags('bookings')
@Controller('opportunities')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class OpportunityBookingOffersController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post(':opportunityId/booking-offers')
  createOffer(
    @CurrentUser() user: User,
    @Param('opportunityId', new ParseUUIDPipe()) opportunityId: string,
    @Body() dto: ApplicationBookingOfferDto,
  ) {
    return this.bookingsService.offerApplication(user.id, opportunityId, dto);
  }
}

@ApiTags('bookings')
@Controller('bookings')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Get()
  async list(@CurrentUser() user: User) {
    return this.bookingsService.list(user.id);
  }

  @Post()
  async createRequest(@CurrentUser() user: User, @Body() dto: CreateBookingRequestDto) {
    const { musicianId, ...payload } = dto;
    return this.bookingsService.create(user.id, musicianId, payload);
  }

  @Post(':musicianId')
  async create(
    @CurrentUser() user: User,
    @Param('musicianId', new ParseUUIDPipe()) musicianId: string,
    @Body() dto: CreateBookingDto,
  ) {
    return this.bookingsService.create(user.id, musicianId, dto);
  }

  @Get(':bookingId')
  async get(@CurrentUser() user: User, @Param('bookingId', new ParseUUIDPipe()) bookingId: string) {
    return this.bookingsService.get(user.id, bookingId);
  }

  @Post(':bookingId/negotiate')
  async negotiate(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: NegotiateBookingDto,
  ) {
    return this.bookingsService.negotiate(user.id, bookingId, dto.terms, dto.message);
  }

  @Post(':bookingId/accept')
  async accept(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: BookingMessageDto,
  ) {
    return this.bookingsService.accept(user.id, bookingId, dto.message);
  }

  @Post(':bookingId/decline')
  async decline(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: BookingMessageDto,
  ) {
    return this.bookingsService.decline(user.id, bookingId, dto.message);
  }

  @Post(':bookingId/confirm')
  async confirm(@CurrentUser() user: User, @Param('bookingId', new ParseUUIDPipe()) bookingId: string) {
    return this.bookingsService.confirm(user.id, bookingId);
  }

  @Post(':bookingId/cancel')
  async cancel(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookingsService.cancel(user.id, bookingId, dto.reason);
  }

  @Post(':bookingId/cancellation-response')
  async respondToCancellation(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: CancellationResponseDto,
  ) {
    return this.bookingsService.respondToCancellation(user.id, bookingId, dto.accepted);
  }

  @Post(':bookingId/completion')
  async reportCompletion(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: BookingMessageDto,
  ) {
    return this.bookingsService.reportCompletion(user.id, bookingId, dto.message);
  }

  @Post(':bookingId/completion-response')
  async respondToCompletion(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: CompletionResponseDto,
  ) {
    return this.bookingsService.respondToCompletion(user.id, bookingId, dto.accepted, dto.note);
  }

  @Post(':bookingId/disputes')
  async reportDispute(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: DisputeDto,
  ) {
    return this.bookingsService.reportDispute(user.id, bookingId, dto.category, dto.description);
  }

  @Post(':bookingId/payments')
  async recordPayment(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: BookingPaymentDto,
  ) {
    return this.bookingsService.recordPayment(user.id, bookingId, dto);
  }

  @Post(':bookingId/payments/:paymentId/acknowledge')
  async acknowledgePayment(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
  ) {
    return this.bookingsService.acknowledgePayment(user.id, bookingId, paymentId);
  }

  @Post(':bookingId/reviews')
  async submitReview(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: BookingReviewDto,
  ) {
    return this.bookingsService.submitReview(user.id, bookingId, dto);
  }

  @Patch(':bookingId')
  async update(
    @CurrentUser() user: User,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: UpdateBookingDto,
  ) {
    return this.bookingsService.update(user.id, bookingId, dto.status, dto.responseMessage);
  }
}
