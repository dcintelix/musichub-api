import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { BookingsController, OpportunityBookingOffersController } from './bookings.controller';
import { BookingProposalsController } from './booking-proposals.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [ChatModule],
  controllers: [BookingsController, BookingProposalsController, OpportunityBookingOffersController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
