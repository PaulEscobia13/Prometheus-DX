import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Member } from '@prisma/client';
import type { ZodType } from 'zod';
import {
  FinancialInput,
  FinancialDecision,
  FinancialReversal,
  WalletEntryEdit,
  WalletBalanceAdjustment,
} from '../../shared/contracts/financial';
import { CurrentMember } from '../auth/current-member.decorator';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { FinancialsService } from './financials.service';
const uuid = new ParseUUIDPipe({ version: '4' });
function parse<T>(schema: ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues[0]?.message);
  return r.data;
}
@Controller('financials')
@UseGuards(SupabaseAuthGuard)
export class FinancialsController {
  constructor(
    @Inject(FinancialsService) private readonly service: FinancialsService,
  ) {}
  @Get() options(@CurrentMember() actor: Member) {
    return this.service.options(actor);
  }
  @Get(':ventureId') detail(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
  ) {
    return this.service.detail(actor, id);
  }
  @Post(':ventureId/transactions') record(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
    @Body() body: unknown,
  ) {
    return this.service.record(actor, id, parse(FinancialInput, body));
  }
  @Post(':ventureId/transactions/:transactionId/edit')
  editEntry(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
    @Param('transactionId', uuid) tx: string,
    @Body() body: unknown,
  ) {
    return this.service.editEntry(actor, id, tx, parse(WalletEntryEdit, body));
  }
  @Post(':ventureId/wallet-adjustments')
  adjustBalance(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
    @Body() body: unknown,
  ) {
    return this.service.adjustBalance(
      actor,
      id,
      parse(WalletBalanceAdjustment, body),
    );
  }
  @Post(':ventureId/claims/:claimId/decision') decide(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
    @Param('claimId', uuid) claimId: string,
    @Body() body: unknown,
  ) {
    return this.service.decide(
      actor,
      id,
      claimId,
      parse(FinancialDecision, body),
    );
  }
  @Post(':ventureId/transactions/:transactionId/reverse') reverse(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
    @Param('transactionId', uuid) tx: string,
    @Body() body: unknown,
  ) {
    return this.service.reverse(actor, id, tx, parse(FinancialReversal, body));
  }
  @Post(':ventureId/evidence')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  upload(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
    @UploadedFile() file?: { buffer: Buffer; originalname: string },
  ) {
    return this.service.upload(actor, id, file);
  }
  @Get(':ventureId/evidence/:evidenceId') evidence(
    @CurrentMember() actor: Member,
    @Param('ventureId', uuid) id: string,
    @Param('evidenceId', uuid) file: string,
  ) {
    return this.service.evidence(actor, id, file);
  }
}
