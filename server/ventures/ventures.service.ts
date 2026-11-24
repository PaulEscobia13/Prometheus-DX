import { randomUUID } from 'node:crypto';
import {
  EquityState,
  type EquityDecisionInput,
  type EquityProposalInput,
  type EquityProposalRecord,
} from '../../shared/contracts/venture-equity';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Member } from '@prisma/client';
import {
  defaultVentureRoles,
  type VentureMembershipRequest,
  type VenturePolicyRequest,
  type VentureSettings,
} from '../../shared/contracts/venture';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class VenturesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async access(
    db: Prisma.TransactionClient,
    actor: Member,
    ventureId: string,
  ) {
    const venture = await db.venture.findUnique({ where: { id: ventureId } });
    if (!venture) throw new NotFoundException('Venture not found.');
    const membership = await db.ventureMembership.findUnique({
      where: { ventureId_memberId: { ventureId, memberId: actor.id } },
    });
    const admin = actor.workspaceRole === 'ADMINISTRATOR';
    if (!admin && (!membership || membership.endedAt))
      throw new NotFoundException('Venture not found.');
    return {
      id: venture.id,
      name: venture.name,
      shortLabel: venture.shortLabel,
      description: venture.description,
      parentId: venture.parentId,
      status: venture.status,
      canManage: admin,
      canManageMembers: admin,
      canGrantPermissions: false,
    };
  }

  async list(actor: Member) {
    const ventures = await this.prisma.venture.findMany({
      where:
        actor.workspaceRole === 'ADMINISTRATOR'
          ? {}
          : { memberships: { some: { memberId: actor.id, endedAt: null } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return Promise.all(
      ventures.map((v) => this.access(this.prisma, actor, v.id)),
    );
  }

  async detail(actor: Member, ventureId: string) {
    const venture = await this.access(this.prisma, actor, ventureId);
    const [members, candidates, history, policies, credits] = await Promise.all(
      [
        this.prisma.ventureMembership.findMany({
          where: { ventureId },
          include: { member: { select: { fullName: true, status: true } } },
          orderBy: { joinedAt: 'asc' },
        }),
        venture.canManageMembers
          ? this.prisma.member.findMany({
              where: { status: 'ACTIVE' },
              select: { id: true, fullName: true },
              orderBy: { fullName: 'asc' },
            })
          : [],
        this.prisma.ventureAuditEvent.findMany({
          where: { ventureId },
          select: { id: true, action: true, createdAt: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 50,
        }),
        this.prisma.venture.findUniqueOrThrow({
          where: { id: ventureId },
          select: {
            equityPolicy: true,
            contributionPolicy: true,
            financialPolicy: venture.canManage,
            customRoles: true,
          },
        }),
        this.prisma.timeContribution.groupBy({
          by: ['memberId'],
          where: { ventureId, reversedAt: null },
          _sum: { credits: true },
          orderBy: [{ _sum: { credits: 'desc' } }, { memberId: 'asc' }],
        }),
      ],
    );
    const totals = credits.map((row) => ({
      memberId: row.memberId,
      name:
        members.find((member) => member.memberId === row.memberId)?.member
          .fullName ?? 'Former member',
      credits: (row._sum.credits ?? new Prisma.Decimal(0)).toFixed(),
    }));
    return {
      venture,
      availableRoles: [...defaultVentureRoles, ...policies.customRoles],
      policies: {
        equity: policies.equityPolicy,
        contribution: policies.contributionPolicy,
        finance: policies.financialPolicy,
      },
      members: members.map((m) => ({
        id: m.id,
        memberId: m.memberId,
        founder: m.founder,
        roles: m.roles,
        permissions: [],
        joinedAt: m.joinedAt,
        endedAt: m.endedAt,
        fullName: m.member.fullName,
        memberStatus: m.member.status,
        active: !m.endedAt,
      })),
      candidates,
      history,
      workCredits: {
        workers: totals,
        total: totals
          .reduce(
            (sum, worker) => sum.plus(worker.credits),
            new Prisma.Decimal(0),
          )
          .toFixed(),
      },
    };
  }

  private async lock(db: Prisma.TransactionClient) {
    // One hierarchy/grant lock keeps parent changes and membership revocations ordered.
    await db.$queryRaw`SELECT pg_advisory_xact_lock(165032, 1)::text`;
  }

  async save(actor: Member, input: VentureSettings, ventureId?: string) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      if (!ventureId && actor.workspaceRole !== 'ADMINISTRATOR')
        throw new ForbiddenException(
          'Only workspace administrators can create ventures.',
        );
      if (ventureId && !(await this.access(db, actor, ventureId)).canManage)
        throw new ForbiddenException(
          'Venture management permission is required.',
        );
      if (input.parentId) {
        // A manager cannot infer or connect an unrelated private venture.
        await this.access(db, actor, input.parentId);
        const seen = new Set(ventureId ? [ventureId] : []);
        let parentId: string | null = input.parentId;
        while (parentId) {
          if (seen.has(parentId))
            throw new BadRequestException(
              'Venture hierarchy cannot contain a cycle.',
            );
          seen.add(parentId);
          const parent: { parentId: string | null; status: string } | null =
            await db.venture.findUnique({
              where: { id: parentId },
              select: { parentId: true, status: true },
            });
          if (!parent || parent.status !== 'ACTIVE')
            throw new BadRequestException('Choose an active parent venture.');
          parentId = parent.parentId;
        }
      }
      const venture = ventureId
        ? await db.venture.update({ where: { id: ventureId }, data: input })
        : await db.venture.create({ data: input });
      await db.ventureAuditEvent.create({
        data: {
          ventureId: venture.id,
          actorMemberId: actor.id,
          action: ventureId ? 'VENTURE_UPDATED' : 'VENTURE_CREATED',
          metadata: input,
        },
      });
      return venture;
    });
  }

  private async equityState(
    db: Prisma.TransactionClient,
    id: string,
    now: Date,
  ) {
    const record = await db.venture.findUniqueOrThrow({
      where: { id },
      select: {
        equityState: true,
        parent: { select: { id: true, name: true, status: true } },
      },
    });
    const state = EquityState.parse(
      record.equityState ?? { currentId: null, proposals: [] },
    );
    for (const proposal of state.proposals) {
      if (
        proposal.status === 'pending' &&
        new Date(proposal.expiresAt) <= now
      ) {
        proposal.status = 'expired';
        proposal.closedAt = proposal.expiresAt;
      }
    }
    const members = await db.ventureMembership.findMany({
      where: { ventureId: id, endedAt: null },
      include: {
        member: {
          select: { id: true, fullName: true, status: true, authUserId: true },
        },
      },
      orderBy: { joinedAt: 'asc' },
    });
    const participants = members
      .filter(({ member }) => member.status === 'ACTIVE')
      .map(({ member }) => ({
        id: member.id,
        kind: 'member' as const,
        name: member.fullName,
      }));
    return {
      state,
      participants: [
        ...participants,
        ...(record.parent?.status === 'ACTIVE'
          ? [
              {
                id: record.parent.id,
                kind: 'venture' as const,
                name: record.parent.name,
              },
            ]
          : []),
      ],
      founders: members
        .filter((membership) => membership.founder)
        .map(({ member }) => member),
    };
  }

  async equity(actor: Member, id: string) {
    await this.access(this.prisma, actor, id);
    const { state, participants } = await this.equityState(
      this.prisma,
      id,
      new Date(),
    );
    return { ...state, participants };
  }

  async proposeEquity(actor: Member, id: string, input: EquityProposalInput) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const venture = await this.access(db, actor, id);
      if (!venture.canManage)
        throw new ForbiddenException(
          'Only workspace admins may propose allocations.',
        );
      if (venture.status !== 'ACTIVE')
        throw new ConflictException('Archived ventures are read-only.');
      const now = new Date();
      const { state, participants, founders } = await this.equityState(
        db,
        id,
        now,
      );
      if (state.currentId !== input.baseId)
        throw new ConflictException(
          'The allocation changed. Reload before proposing an update.',
        );
      if (state.proposals.some((proposal) => proposal.status === 'pending'))
        throw new ConflictException(
          'An allocation proposal is already pending.',
        );
      if (
        !founders.length ||
        founders.some(
          (founder) => founder.status !== 'ACTIVE' || !founder.authUserId,
        )
      )
        throw new ConflictException(
          'All active founder memberships must have active workspace accounts before voting.',
        );
      const current = state.proposals.find(
        (proposal) => proposal.id === state.currentId,
      );
      const allocations = input.allocations.map((allocation) => {
        const match = [...participants, ...(current?.allocations ?? [])].find(
          (participant) =>
            participant.id === allocation.id &&
            participant.kind === allocation.kind,
        );
        if (!match)
          throw new BadRequestException(
            'Choose an eligible venture participant.',
          );
        return { ...allocation, name: match.name };
      });
      if (
        current &&
        current.allocations.length === allocations.length &&
        allocations.every((allocation) =>
          current.allocations.some(
            (previous) =>
              previous.id === allocation.id &&
              previous.kind === allocation.kind &&
              previous.pool === allocation.pool &&
              previous.basisPoints === allocation.basisPoints,
          ),
        )
      )
        throw new BadRequestException(
          'Change at least one allocation before submitting.',
        );
      const proposal: EquityProposalRecord = {
        id: randomUUID(),
        baseId: input.baseId,
        reason: input.reason,
        author: { id: actor.id, name: actor.fullName },
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 7 * 86400000).toISOString(),
        status: 'pending',
        allocations,
        voters: founders.map((founder) => ({
          id: founder.id,
          name: founder.fullName,
        })),
        votes: [],
      };
      state.proposals.unshift(proposal);
      await db.venture.update({ where: { id }, data: { equityState: state } });
      await db.ventureAuditEvent.create({
        data: {
          ventureId: id,
          actorMemberId: actor.id,
          action: 'EQUITY_PROPOSAL_SUBMITTED',
          metadata: { proposalId: proposal.id },
        },
      });
      return { id: proposal.id };
    });
  }

  async decideEquity(actor: Member, id: string, input: EquityDecisionInput) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const venture = await this.access(db, actor, id);
      if (venture.status !== 'ACTIVE')
        throw new ConflictException('Archived ventures are read-only.');
      const now = new Date();
      const { state, founders, participants } = await this.equityState(
        db,
        id,
        now,
      );
      const proposal = state.proposals.find(
        (entry) => entry.id === input.proposalId,
      );
      if (!proposal || proposal.status !== 'pending')
        throw new ConflictException('This proposal is no longer open.');
      if (proposal.baseId !== state.currentId)
        throw new ConflictException(
          'This proposal is based on an older allocation.',
        );
      if (input.decision === 'withdraw') {
        if (!venture.canManage)
          throw new ForbiddenException(
            'Only workspace admins may withdraw proposals.',
          );
        proposal.status = 'withdrawn';
      } else {
        if (!proposal.voters.some((voter) => voter.id === actor.id))
          throw new ForbiddenException('Only the named founders may vote.');
        const eligible = new Set(
          founders
            .filter((member) => member.status === 'ACTIVE' && member.authUserId)
            .map((member) => member.id),
        );
        if (
          eligible.size !== proposal.voters.length ||
          proposal.voters.some((voter) => !eligible.has(voter.id))
        )
          throw new ConflictException(
            'Founder eligibility changed. Withdraw the proposal and resubmit it.',
          );
        if (proposal.votes.some((vote) => vote.voterId === actor.id))
          throw new ConflictException('Your vote is already recorded.');
        const previous = state.proposals.find(
          (entry) => entry.id === state.currentId,
        );
        const allowed = new Set(
          [...participants, ...(previous?.allocations ?? [])].map(
            (row) => row.kind + row.id,
          ),
        );
        if (
          input.decision === 'approve' &&
          proposal.allocations.some((row) => !allowed.has(row.kind + row.id))
        )
          throw new ConflictException(
            'An allocation participant is no longer eligible. Withdraw and resubmit.',
          );
        proposal.votes.push({
          voterId: actor.id,
          decision: input.decision,
          at: now.toISOString(),
        });
        if (input.decision === 'reject') proposal.status = 'rejected';
        else if (proposal.votes.length === proposal.voters.length) {
          proposal.status = 'approved';
          state.currentId = proposal.id;
        }
      }
      if (proposal.status !== 'pending') proposal.closedAt = now.toISOString();
      await db.venture.update({ where: { id }, data: { equityState: state } });
      await db.ventureAuditEvent.create({
        data: {
          ventureId: id,
          actorMemberId: actor.id,
          action:
            proposal.status === 'approved'
              ? 'EQUITY_ALLOCATION_APPROVED'
              : 'EQUITY_PROPOSAL_DECISION',
          metadata: {
            proposalId: proposal.id,
            decision: input.decision,
            status: proposal.status,
          },
        },
      });
      return { id: proposal.id };
    });
  }

  async savePolicy(actor: Member, id: string, input: VenturePolicyRequest) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const venture = await this.access(db, actor, id);
      if (!venture.canManage)
        throw new ForbiddenException(
          'You do not have permission to edit this policy.',
        );
      if (venture.status === 'ARCHIVED')
        throw new ConflictException('Archived venture policies are read-only.');

      const field = {
        equity: 'equityPolicy',
        contribution: 'contributionPolicy',
        finance: 'financialPolicy',
      }[input.section];
      await db.venture.update({
        where: { id },
        data: { [field]: input.policy },
      });
      await db.ventureAuditEvent.create({
        data: {
          ventureId: id,
          actorMemberId: actor.id,
          action: 'VENTURE_POLICY_UPDATED',
          metadata: { section: input.section },
        },
      });
      return { id };
    });
  }

  async createRole(actor: Member, ventureId: string, name: string) {
    return this.saveRole(actor, ventureId, null, name);
  }

  async updateRole(
    actor: Member,
    ventureId: string,
    current: string,
    name: string | null,
  ) {
    return this.saveRole(actor, ventureId, current, name);
  }

  private async saveRole(
    actor: Member,
    ventureId: string,
    current: string | null,
    name: string | null,
  ) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const venture = await this.access(db, actor, ventureId);
      if (!venture.canManageMembers)
        throw new ForbiddenException(
          'Venture member management permission is required.',
        );
      if (venture.status === 'ARCHIVED')
        throw new ConflictException('Archived venture roles are read-only.');
      const { customRoles } = await db.venture.findUniqueOrThrow({
        where: { id: ventureId },
        select: { customRoles: true },
      });
      if (current !== null && !customRoles.includes(current))
        throw new NotFoundException('Custom venture role not found.');
      if (current !== null && current === name) return { id: ventureId };
      const otherRoles = customRoles.filter((role) => role !== current);
      if (
        name !== null &&
        [...defaultVentureRoles, ...otherRoles].some(
          (role) => role.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new ConflictException(
          'A role with this name already exists in this venture.',
        );
      for (const role of new Set(
        [current, name].filter((role) => role !== null),
      )) {
        const roleName = { equals: role, mode: 'insensitive' as const };
        const [membership, schedule, rate] = await Promise.all([
          current === role &&
            db.ventureMembership.findFirst({
              where: { ventureId, roles: { has: role } },
              select: { id: true },
            }),
          db.scheduleBlock.findFirst({
            where: { ventureId, roleName },
            select: { id: true },
          }),
          db.ghrrRate.findFirst({
            where: { ventureId, roleName },
            select: { id: true },
          }),
        ]);
        if (membership || schedule || rate)
          throw new ConflictException(
            `“${role}” is used by a membership, schedule, or GHRR rate.`,
          );
      }
      await db.venture.update({
        where: { id: ventureId },
        data: {
          customRoles: name === null ? otherRoles : [...otherRoles, name],
        },
      });
      await db.ventureAuditEvent.create({
        data: {
          ventureId,
          actorMemberId: actor.id,
          action:
            current === null
              ? 'ROLE_CREATED'
              : name === null
                ? 'ROLE_DELETED'
                : 'ROLE_RENAMED',
          metadata: { before: current, after: name },
        },
      });
      return { id: ventureId };
    });
  }

  async membership(
    actor: Member,
    ventureId: string,
    input: VentureMembershipRequest,
  ) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const venture = await this.access(db, actor, ventureId);
      if (!venture.canManageMembers)
        throw new ForbiddenException(
          'Venture member management permission is required.',
        );
      if (venture.status === 'ARCHIVED')
        throw new ConflictException(
          'Archived venture memberships are read-only.',
        );
      if (
        input.roles.some(
          (role) =>
            !defaultVentureRoles.some((defaultRole) => defaultRole === role),
        )
      ) {
        const { customRoles } = await db.venture.findUniqueOrThrow({
          where: { id: ventureId },
          select: { customRoles: true },
        });
        if (
          input.roles.some(
            (role) => ![...defaultVentureRoles, ...customRoles].includes(role),
          )
        )
          throw new BadRequestException(
            'Choose roles defined for this venture.',
          );
      }
      const member = await db.member.findUnique({
        where: { id: input.memberId },
        select: { id: true, status: true, ventureId: true },
      });
      if (!member || (input.active && member.status !== 'ACTIVE'))
        throw new BadRequestException('Choose an active workspace member.');
      const previous = await db.ventureMembership.findUnique({
        where: { ventureId_memberId: { ventureId, memberId: member.id } },
      });
      // PostgreSQL checks the candidate INSERT before resolving ON CONFLICT.
      // Use one timestamp for its join/end fields, including an existing membership update.
      const writeTime = new Date(
        Math.max(Date.now(), previous?.joinedAt?.getTime() ?? 0),
      );
      const result = await db.ventureMembership.upsert({
        where: { ventureId_memberId: { ventureId, memberId: member.id } },
        create: {
          ventureId,
          memberId: member.id,
          joinedAt: writeTime,
          roles: input.roles,
          founder: input.founder,
          permissions: [],
          endedAt: input.active ? null : writeTime,
        },
        update: {
          roles: input.roles,
          founder: input.founder,
          permissions: [],
          endedAt: input.active ? null : writeTime,
        },
      });
      if (!input.active) {
        const replacement = await db.ventureMembership.findFirst({
          where: {
            memberId: member.id,
            endedAt: null,
            venture: { status: 'ACTIVE' },
          },
          orderBy: { joinedAt: 'asc' },
        });
        await db.member.updateMany({
          where: { id: member.id, ventureId },
          data: { ventureId: replacement?.ventureId ?? null },
        });
        await db.member.updateMany({
          where: { id: member.id, visiworkVentureId: ventureId },
          data: { visiworkVentureId: null },
        });
      } else if (!member.ventureId) {
        await db.member.update({
          where: { id: member.id },
          data: { ventureId },
        });
      }
      await db.ventureAuditEvent.create({
        data: {
          ventureId,
          actorMemberId: actor.id,
          action: input.active ? 'MEMBERSHIP_SAVED' : 'MEMBERSHIP_ENDED',
          metadata: {
            before: previous
              ? {
                  roles: previous.roles,
                  permissions: previous.permissions,
                  founder: previous.founder,
                  active: !previous.endedAt,
                }
              : null,
            after: { ...input, permissions: [] },
          },
        },
      });
      return result;
    });
  }
}
