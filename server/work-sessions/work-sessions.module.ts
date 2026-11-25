import { WorkContributionsService } from './work-contributions.service';
import { WorkContributionsController } from './work-contributions.controller';
import { Module } from '@nestjs/common';
import { WorkSessionsController } from './work-sessions.controller';
import { WorkSessionsService } from './work-sessions.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { WorkSessionIdleReminderService } from './work-session-idle-reminder.service';
import { WorkSessionIdleCronController } from './work-session-idle-cron.controller';

@Module({
  imports: [NotificationsModule],
  controllers: [WorkContributionsController, WorkSessionsController, WorkSessionIdleCronController],
  providers: [WorkContributionsService, WorkSessionsService, WorkSessionIdleReminderService],
  exports: [WorkSessionsService],
})
export class WorkSessionsModule {}
