import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MessagingModule } from '../messaging/messaging.module';
import { MembershipModule } from '../membership/membership.module';
import { ChatGateway } from './chat.gateway';

@Module({
  imports: [AuthModule, MessagingModule, MembershipModule],
  providers: [ChatGateway],
  exports: [ChatGateway],
})
export class ChatModule {}
