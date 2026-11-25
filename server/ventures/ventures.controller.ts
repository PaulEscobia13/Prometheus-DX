import {
  EquityProposalRequest,
  EquityDecisionRequest,
} from '../../shared/contracts/venture-equity';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { Member } from '@prisma/client';
import {
  CreateVentureRoleSchema,
  VentureMembershipRequestSchema,
  VenturePolicyRequestSchema,
  VentureRoleSchema,
  VentureSettingsSchema,
} from '../../shared/contracts/venture';
import { CurrentMember } from '../auth/current-member.decorator';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { VenturesService } from './ventures.service';

@Controller('ventures')
@UseGuards(SupabaseAuthGuard)
export class VenturesController {
  constructor(
    @Inject(VenturesService) private readonly ventures: VenturesService,
  ) {}
  @Get()
  list(@CurrentMember() actor: Member) {
    return this.ventures.list(actor);
  }
  @Get(':id')
  detail(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.ventures.detail(actor, id);
  }
  @Post()
  create(@CurrentMember() actor: Member, @Body() body: unknown) {
    const result = VentureSettingsSchema.safeParse(body);
    if (!result.success)
      throw new BadRequestException(result.error.issues[0]?.message);
    return this.ventures.save(actor, result.data);
  }
  @Patch(':id')
  save(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const result = VentureSettingsSchema.safeParse(body);
    if (!result.success)
      throw new BadRequestException(result.error.issues[0]?.message);
    return this.ventures.save(actor, result.data, id);
  }
  @Get(':id/equity')
  equity(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.ventures.equity(actor, id);
  }

  @Post(':id/equity')
  proposeEquity(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const parsed = EquityProposalRequest.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException(parsed.error.issues[0]?.message);
    return this.ventures.proposeEquity(actor, id, parsed.data);
  }

  @Patch(':id/equity')
  decideEquity(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const parsed = EquityDecisionRequest.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException(parsed.error.issues[0]?.message);
    return this.ventures.decideEquity(actor, id, parsed.data);
  }

  @Patch(':id/policy')
  policy(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const result = VenturePolicyRequestSchema.safeParse(body);
    if (!result.success)
      throw new BadRequestException(result.error.issues[0]?.message);
    return this.ventures.savePolicy(actor, id, result.data);
  }

  @Post(':id/roles')
  createRole(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const result = CreateVentureRoleSchema.safeParse(body);
    if (!result.success)
      throw new BadRequestException(result.error.issues[0]?.message);
    return this.ventures.createRole(actor, id, result.data.name);
  }

  @Patch(':id/roles')
  renameRole(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('name') name: unknown,
    @Body() body: unknown,
  ) {
    const current = VentureRoleSchema.safeParse(name);
    const update = CreateVentureRoleSchema.safeParse(body);
    if (!current.success || !update.success)
      throw new BadRequestException('Enter a valid role name.');
    return this.ventures.updateRole(actor, id, current.data, update.data.name);
  }

  @Delete(':id/roles')
  deleteRole(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query('name') name: unknown,
  ) {
    const result = VentureRoleSchema.safeParse(name);
    if (!result.success)
      throw new BadRequestException('Enter a valid role name.');
    return this.ventures.updateRole(actor, id, result.data, null);
  }

  @Post(':id/members')
  membership(
    @CurrentMember() actor: Member,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: unknown,
  ) {
    const result = VentureMembershipRequestSchema.safeParse(body);
    if (!result.success)
      throw new BadRequestException(result.error.issues[0]?.message);
    return this.ventures.membership(actor, id, result.data);
  }
}
