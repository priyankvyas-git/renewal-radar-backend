import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { ProjectRecordsController } from './project-records.controller';
import { RecordsController } from './records.controller';
import { RecordsService } from './records.service';

@Module({
  imports: [AuthModule, MailModule],
  controllers: [RecordsController, ProjectRecordsController],
  providers: [RecordsService],
})
export class RecordsModule {}
