import { TimeInInput } from '../../shared/contracts/work-contribution';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { Member } from '@prisma/client';
import { z } from 'zod';
import {
  CorrectWorkSessionRequestSchema,
  TimeOutWorkSessionRequestSchema,
  WorkSessionWeekQuerySchema,
} from '../../shared/contracts/work-session';
import { CurrentMember } from '../auth/current-member.decorator';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { WorkSessionsService } from './work-sessions.service';
import { WorkSessionIdleReminderService } from './work-session-idle-reminder.service';

@Controller('work-sessions')
@UseGuards(SupabaseAuthGuard)
export class WorkSessionsController {
  constructor(
    @Inject(WorkSessionsService)
    private readonly workSessionsService: WorkSessionsService,
    @Inject(WorkSessionIdleReminderService)
    private readonly idleReminderService: WorkSessionIdleReminderService,
  ) {}

  @Get('current')
  current(@CurrentMember() member: Member) {
    return this.workSessionsService.getCurrent(member);
  }

  @Post('time-in')
  timeIn(@CurrentMember() member: Member, @Body() body: unknown) {
    const input = TimeInInput.safeParse(body);
    if (!input.success)
      throw new BadRequestException('Select a venture before Time In.');
    return this.workSessionsService.timeIn(member, input.data);
  }

  @Post('continue')
  continueSession(@CurrentMember() member: Member) {
    return this.workSessionsService.continueSession(member);
  }

  @Post('activity')
  activity(@CurrentMember() member: Member) {
    return this.idleReminderService.recordActivity(member.id);
  }

  @Post('idle-reminders/claim')
  claimIdleReminder(@CurrentMember() member: Member, @Body() body: unknown) {
    const parsed = z.object({ sessionId: z.string().uuid() }).safeParse(body);
    if (!parsed.success)
      throw new BadRequestException('A valid session is required.');
    return this.idleReminderService.claimBrowserReminder(
      member.id,
      parsed.data.sessionId,
    );
  }

  @Post('time-out')
  timeOut(@CurrentMember() member: Member, @Body() body: unknown) {
    const parsed = TimeOutWorkSessionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'A work summary is required.',
      );
    }
    return this.workSessionsService.timeOut(member, parsed.data);
  }

  @Get('history')
  history(@CurrentMember() member: Member, @Query() query: unknown) {
    const parsed = WorkSessionWeekQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message);
    }
    return this.workSessionsService.getHistory(member, parsed.data.week);
  }

  // All authenticated workspace members can compare an active teammate's
  // attendance with their shared recurring schedule. Writes remain owner-only.
  @Get('members/:memberId/history')
  memberHistory(
    @CurrentMember() member: Member,
    @Param('memberId', new ParseUUIDPipe({ version: '4' })) memberId: string,
    @Query() query: unknown,
  ) {
    const parsed = WorkSessionWeekQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message);
    }
    return this.workSessionsService.getMemberHistory(
      member,
      memberId,
      parsed.data.week,
    );
  }

  @Post(':workSessionId/corrections')
  correct(
    @CurrentMember() member: Member,
    @Param('workSessionId', new ParseUUIDPipe({ version: '4' }))
    workSessionId: string,
    @Body() body: unknown,
  ) {
    const parsed = CorrectWorkSessionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'Invalid correction.',
      );
    }
    return this.workSessionsService.correct(member, workSessionId, parsed.data);
  }
}
