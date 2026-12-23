import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { User } from '../users/user.entity';
import { BookingsService } from './bookings.service';

class ProposeServicesDto {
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
  @IsDateString()
  startTime?: string;

  @IsOptional()
  @IsDateString()
  endTime?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  durationMinutes?: number;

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
  @MaxLength(1000)
  transport?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  accommodation?: string;
}

@ApiTags('bookings')
@Controller('organizations')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class BookingProposalsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post(':organizationId/proposals')
  propose(
    @CurrentUser() user: User,
    @Param('organizationId', new ParseUUIDPipe()) organizationId: string,
    @Body() dto: ProposeServicesDto,
  ) {
    return this.bookingsService.proposeToOrganization(user.id, organizationId, dto);
  }
}
