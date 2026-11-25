import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { Member } from '@prisma/client';
import {
  GhrrInput,
  ReviewInput,
  RevisionInput,
} from '../../shared/contracts/work-contribution';
import { CurrentMember } from '../auth/current-member.decorator';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { WorkContributionsService } from './work-contributions.service';

@Controller()
@UseGuards(SupabaseAuthGuard)
export class WorkContributionsController {
  constructor(
    @Inject(WorkContributionsService)
    private readonly service: WorkContributionsService,
  ) {}

  @Get('ventures/:id/ghrr')
  rates(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.rates(actor, id);
  }

  @Post('ventures/:id/ghrr')
  configure(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const input = GhrrInput.safeParse(body);
    if (!input.success)
      throw new BadRequestException(input.error.issues[0]?.message);
    return this.service.saveRate(actor, id, input.data);
  }

  @Get('work-sessions/start-options')
  options(@CurrentMember() actor: Member) {
    return this.service.startOptions(actor);
  }

  @Get('work-sessions/reviews')
  inbox(@CurrentMember() actor: Member) {
    return this.service.inbox(actor);
  }

  @Post('work-sessions/reviews/:id')
  decide(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const input = ReviewInput.safeParse(body);
    if (!input.success)
      throw new BadRequestException(input.error.issues[0]?.message);
    return this.service.decide(actor, id, input.data);
  }

  @Post('work-sessions/reviews/:id/revisions')
  revise(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const input = RevisionInput.safeParse(body);
    if (!input.success)
      throw new BadRequestException(input.error.issues[0]?.message);
    return this.service.revise(actor, id, input.data);
  }
}
