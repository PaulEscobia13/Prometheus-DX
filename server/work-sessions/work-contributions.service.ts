import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Member, type WorkSession } from '@prisma/client';
import { z } from 'zod';
import {
  GhrrInput,
  ReviewInput,
  ReviewState,
  RevisionInput,
} from '../../shared/contracts/work-contribution';
import { durationSeconds } from '../../shared/work-session-time';
import { PrismaService } from '../database/prisma.service';

function roleAllowed(roles: string[], name: string) {
  return (roles.length ? roles : ['General']).some(
    (role) => role.toLowerCase() === name.toLowerCase(),
  );
}

function scheduledRoles(
  blocks: { roleName: string | null; startTime: Date; endTime: Date }[],
) {
  const roles = new Map<string, number>();
  for (const block of blocks) {
    const role = (block.roleName || 'General').toLowerCase();
    const minute = (time: Date) =>
      time.getUTCHours() * 60 + time.getUTCMinutes();
    const minutes = (minute(block.endTime) || 1440) - minute(block.startTime);
    roles.set(role, (roles.get(role) ?? 0) + minutes);
  }
  return [...roles].map(([role, minutes]) => ({ role, minutes }));
}

const snapshotSchema = z.object({
  timeIn: z.string(),
  timeOut: z.string(),
  summary: z.string(),
  ventureName: z.string(),
  contributorName: z.string(),
  projectName: z.string().nullable(),
});

@Injectable()
export class WorkContributionsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async lock(db: Prisma.TransactionClient) {
    await db.$queryRaw`SELECT pg_advisory_xact_lock(165032, 1)::text`;
  }

  async ventureAccess(db: Prisma.TransactionClient, actor: Member, id: string) {
    const venture = await db.venture.findUnique({ where: { id } });
    const membership = await db.ventureMembership.findUnique({
      where: { ventureId_memberId: { ventureId: id, memberId: actor.id } },
    });
    if (
      !venture ||
      (actor.workspaceRole !== 'ADMINISTRATOR' &&
        (!membership || membership.endedAt))
    )
      throw new NotFoundException('Venture not found.');
    return venture;
  }

  async rates(actor: Member, ventureId: string) {
    await this.ventureAccess(this.prisma, actor, ventureId);
    const admin = actor.workspaceRole === 'ADMINISTRATOR';
    const rates = await this.prisma.ghrrRate.findMany({
      where: { ventureId, ...(admin ? {} : { memberId: actor.id }) },
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
    });
    const memberships = await this.prisma.ventureMembership.findMany({
      where: {
        ventureId,
        endedAt: null,
        ...(admin ? {} : { memberId: actor.id }),
      },
      include: { member: true },
    });
    return {
      rates: rates.map((rate) => ({
        id: rate.id,
        memberId: rate.memberId,
        roleName: rate.roleName,
        annualHours: Number(rate.annualHours),
        marketMonthly: rate.marketMonthly.toString(),
        actualMonthly: rate.actualMonthly.toString(),
        multiplier: rate.multiplier.toString(),
        hourlyRate: rate.hourlyRate.toString(),
        effectiveFrom: rate.effectiveFrom.toISOString(),
        createdAt: rate.createdAt.toISOString(),
      })),
      members: await Promise.all(
        memberships.map(async ({ member, roles }) => ({
          id: member.id,
          name: member.fullName,
          roles: roles.length ? roles : ['General'],
          schedule: scheduledRoles(
            await this.prisma.scheduleBlock.findMany({
              where: { ventureId, schedule: { memberId: member.id } },
            }),
          ),
        })),
      ),
    };
  }

  async saveRate(
    actor: Member,
    ventureId: string,
    raw: z.input<typeof GhrrInput>,
  ) {
    const body = GhrrInput.parse(raw);
    if (actor.workspaceRole !== 'ADMINISTRATOR')
      throw new ForbiddenException('Only admins may configure GHRR.');
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const venture = await this.ventureAccess(db, actor, ventureId);
      if (venture.status !== 'ACTIVE')
        throw new ConflictException('Archived ventures are read-only.');
      const membership = await db.ventureMembership.findUnique({
        where: { ventureId_memberId: { ventureId, memberId: body.memberId } },
      });
      if (!membership || membership.endedAt)
        throw new BadRequestException('Choose an active venture member.');
      const effectiveFrom = new Date(body.effectiveFrom ?? Date.now());
      const roleRates = await db.ghrrRate.findMany({
        where: {
          ventureId,
          memberId: body.memberId,
          roleName: { equals: body.roleName, mode: 'insensitive' },
        },
        orderBy: { effectiveFrom: 'desc' },
      });
      const latest = roleRates[0];
      if (latest && effectiveFrom <= latest.effectiveFrom)
        throw new ConflictException(
          'A new rate must start after the latest rate. Historical rates are preserved.',
        );
      const overlapping = await db.workVerification.findFirst({
        where: {
          rateId: { in: roleRates.map((rate) => rate.id) },
          ventureId,
          contributorId: body.memberId,
          status: { not: 'SUPERSEDED' },
          hourlyRate: { not: null },
          snapshot: { path: ['timeIn'], gte: effectiveFrom.toISOString() },
        },
      });
      if (overlapping)
        throw new ConflictException(
          'This effective date overlaps an already valued shift. Choose a later date.',
        );
      if (
        !(membership.roles.length ? membership.roles : ['General']).some(
          (role) => role.toLowerCase() === body.roleName.toLowerCase(),
        )
      )
        throw new BadRequestException(
          'Choose a role assigned in Members & roles.',
        );
      const scheduledMinutes =
        scheduledRoles(
          await db.scheduleBlock.findMany({
            where: { ventureId, schedule: { memberId: body.memberId } },
          }),
        ).find((entry) => entry.role === body.roleName.toLowerCase())
          ?.minutes ?? 0;
      if (!scheduledMinutes)
        throw new BadRequestException(
          'Assign planned hours to this venture and role in Schedule before saving a rate.',
        );
      const annualMinutes = scheduledMinutes * 52;
      const annualHours = new Prisma.Decimal(annualMinutes)
        .div(60)
        .toDecimalPlaces(8);
      const hourlyRate = new Prisma.Decimal(body.marketMonthly)
        .minus(body.actualMonthly)
        .mul(12)
        .mul(body.multiplier)
        .mul(60)
        .div(annualMinutes)
        .toDecimalPlaces(8);
      const rate = await db.ghrrRate.create({
        data: {
          ...body,
          annualHours,
          effectiveFrom,
          ventureId,
          hourlyRate,
          createdBy: actor.id,
        },
      });
      await db.ventureAuditEvent.create({
        data: {
          ventureId,
          actorMemberId: actor.id,
          action: 'GHRR_CONFIGURED',
          metadata: {
            rateId: rate.id,
            memberId: body.memberId,
            effectiveFrom: effectiveFrom.toISOString(),
            roleName: body.roleName,
          },
        },
      });
      return { id: rate.id };
    });
  }

  async availableRates(
    db: Prisma.TransactionClient,
    ventureId: string,
    memberId: string,
    at: Date,
  ) {
    const rates = await db.ghrrRate.findMany({
      where: { ventureId, memberId, effectiveFrom: { lte: at } },
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
    });
    return [
      ...new Map(
        rates
          .slice()
          .reverse()
          .map((rate) => [rate.roleName.toLowerCase(), rate]),
      ).values(),
    ];
  }

  async selectRate(
    db: Prisma.TransactionClient,
    ventureId: string,
    memberId: string,
    at: Date,
    rateId?: string | null,
    currentAssignment = false,
  ) {
    const allRates = await this.availableRates(db, ventureId, memberId, at);
    const membership = currentAssignment
      ? await db.ventureMembership.findUnique({
          where: { ventureId_memberId: { ventureId, memberId } },
        })
      : null;
    const rates = currentAssignment
      ? allRates.filter((rate) =>
          roleAllowed(membership?.roles ?? [], rate.roleName),
        )
      : allRates;
    if (rateId) {
      const rate = rates.find((entry) => entry.id === rateId);
      if (!rate)
        throw new BadRequestException(
          'Choose an applicable GHRR role for this venture and member.',
        );
      return rate;
    }
    if (rates.length > 1)
      throw new BadRequestException('Choose the GHRR role for this shift.');
    return rates[0] ?? null;
  }

  async startOptions(actor: Member) {
    const memberships = await this.prisma.ventureMembership.findMany({
      where: {
        memberId: actor.id,
        endedAt: null,
        joinedAt: { lte: new Date() },
        venture: { status: 'ACTIVE' },
      },
      include: { venture: true },
    });
    const projects = await this.prisma.project.findMany({
      where: {
        status: { not: 'ARCHIVED' },
        OR: [
          { leadMemberId: actor.id },
          { members: { some: { memberId: actor.id } } },
        ],
      },
      include: { ventures: true },
    });
    const rates = (
      await Promise.all(
        memberships.map(async (membership) =>
          (
            await this.availableRates(
              this.prisma,
              membership.ventureId,
              actor.id,
              new Date(),
            )
          ).filter((rate) => roleAllowed(membership.roles, rate.roleName)),
        ),
      )
    ).flat();
    return {
      rates: rates.map((rate) => ({
        id: rate.id,
        ventureId: rate.ventureId,
        roleName: rate.roleName,
        hourlyRate: rate.hourlyRate.toString(),
      })),
      ventures: memberships.map(({ venture }) => ({
        id: venture.id,
        name: venture.name,
      })),
      projects: projects.map((project) => ({
        id: project.id,
        name: project.name,
        ventureIds: project.ventures.map((link) => link.ventureId),
      })),
    };
  }

  async validateStart(
    db: Prisma.TransactionClient,
    actor: Member,
    ventureId: string,
    projectId: string | null,
  ) {
    const membership = await db.ventureMembership.findFirst({
      where: {
        memberId: actor.id,
        ventureId,
        endedAt: null,
        joinedAt: { lte: new Date() },
        venture: { status: 'ACTIVE' },
      },
    });
    if (!membership)
      throw new ForbiddenException('Choose a venture you belong to.');
    if (projectId) {
      const project = await db.project.findFirst({
        where: {
          id: projectId,
          status: { not: 'ARCHIVED' },
          ventures: { some: { ventureId } },
          OR: [
            { leadMemberId: actor.id },
            { members: { some: { memberId: actor.id } } },
          ],
        },
      });
      if (!project)
        throw new ForbiddenException(
          'Choose an accessible project linked to this venture.',
        );
    }
  }

  async notify(
    db: Prisma.TransactionClient,
    recipient: string,
    actor: string,
    eventKey: string,
    message: string,
  ) {
    await db.notification.upsert({
      where: {
        recipientMemberId_eventKey: { recipientMemberId: recipient, eventKey },
      },
      create: {
        recipientMemberId: recipient,
        actorMemberId: actor,
        type: 'WORK_VERIFICATION',
        eventKey,
        data: { message },
      },
      update: {},
    });
  }

  async verificationContext(
    db: Prisma.TransactionClient,
    ventureId: string,
    memberId: string,
    timeIn: Date,
  ) {
    const memberships = await db.ventureMembership.findMany({
      where: {
        ventureId,
        founder: true,
        joinedAt: { lte: timeIn },
        OR: [{ endedAt: null }, { endedAt: { gt: timeIn } }],
      },
      include: { member: true },
    });
    return {
      founder: memberships.some(
        (membership) => membership.memberId === memberId,
      ),
      reviewers: memberships
        .filter((membership) => membership.memberId !== memberId)
        .map(({ member }) => ({ id: member.id, name: member.fullName })),
    };
  }

  async createVerification(db: Prisma.TransactionClient, session: WorkSession) {
    if (!session.ventureId || !session.timeOut) return;
    const contextSchema = z.object({
      founder: z.boolean(),
      reviewers: ReviewState.shape.reviewers,
    });
    const context = contextSchema.parse(
      session.verificationContext ??
        (await this.verificationContext(
          db,
          session.ventureId,
          session.memberId,
          session.timeIn,
        )),
    );
    if (!context.founder) return;
    const reviewers = context.reviewers;
    const rate = session.ghrrRateId
      ? await db.ghrrRate.findUnique({ where: { id: session.ghrrRateId } })
      : await this.selectRate(
          db,
          session.ventureId,
          session.memberId,
          session.timeIn,
        );
    const venture = await db.venture.findUniqueOrThrow({
      where: { id: session.ventureId },
    });
    const member = await db.member.findUniqueOrThrow({
      where: { id: session.memberId },
    });
    const project = session.projectId
      ? await db.project.findUnique({ where: { id: session.projectId } })
      : null;
    const verification = await db.workVerification.create({
      data: {
        sessionId: session.id,
        ventureId: venture.id,
        contributorId: session.memberId,
        review: {
          reviewers,
          decisions: [],
        },
        rateId: rate?.id,
        hourlyRate: rate?.hourlyRate,
        seconds: durationSeconds(session.timeIn, session.timeOut),
        snapshot: {
          timeIn: session.timeIn.toISOString(),
          timeOut: session.timeOut.toISOString(),
          summary: session.summary ?? '',
          ventureName: venture.name,
          contributorName: member.fullName,
          projectName: project?.name ?? null,
        },
      },
    });
    for (const reviewer of reviewers) {
      await this.notify(
        db,
        reviewer.id,
        member.id,
        'work-review:' + verification.id,
        member.fullName + ' has a completed shift awaiting your review.',
      );
    }
  }

  async inbox(actor: Member) {
    const records = await this.prisma.workVerification.findMany({
      where: {
        OR: [
          { contributorId: actor.id },
          {
            status: { in: ['PENDING', 'CLARIFICATION'] },
            review: { path: ['reviewers'], array_contains: [{ id: actor.id }] },
          },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const credits = await this.prisma.timeContribution.findMany({
      where: {
        verificationId: { in: records.map((entry) => entry.id) },
        reversedAt: null,
      },
    });
    const mapped = records.map((record) => ({
      ...snapshotSchema.parse(record.snapshot),
      id: record.id,
      sessionId: record.sessionId,
      ventureId: record.ventureId,
      contributorId: record.contributorId,
      status: record.status,
      seconds: record.seconds,
      rate: record.hourlyRate?.toString() ?? null,
      credits:
        credits
          .find((credit) => credit.verificationId === record.id)
          ?.credits.toString() ?? null,
      review: ReviewState.parse(record.review),
    }));
    return {
      own: mapped.filter((record) => record.contributorId === actor.id),
      assigned: mapped.filter(
        (record) =>
          record.review.reviewers.some((member) => member.id === actor.id) &&
          !record.review.decisions.some(
            (decision) => decision.memberId === actor.id,
          ) &&
          ['PENDING', 'CLARIFICATION'].includes(record.status),
      ),
    };
  }

  async decide(actor: Member, id: string, input: z.infer<typeof ReviewInput>) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const record = await db.workVerification.findUnique({ where: { id } });
      if (!record) throw new NotFoundException('Verification not found.');
      const review = ReviewState.parse(record.review);
      if (
        record.contributorId === actor.id ||
        !review.reviewers.some((member) => member.id === actor.id)
      )
        throw new ForbiddenException(
          'You are not an independent assigned reviewer.',
        );
      await this.ventureAccess(db, actor, record.ventureId);
      if (
        !['PENDING', 'CLARIFICATION'].includes(record.status) ||
        review.decisions.some((entry) => entry.memberId === actor.id)
      )
        throw new ConflictException('This review has already been handled.');
      if (!review.reviewers.length)
        throw new ConflictException('Reviewer configuration is required.');
      review.decisions.push({
        memberId: actor.id,
        ...input,
        at: new Date().toISOString(),
      });
      let status =
        input.decision === 'REJECTED'
          ? 'REJECTED'
          : input.decision === 'CLARIFICATION'
            ? 'CLARIFICATION'
            : record.status;
      const approved =
        review.decisions.filter((decision) => decision.decision === 'APPROVED')
          .length === review.reviewers.length;
      let rateId = record.rateId;
      let hourlyRate = record.hourlyRate;
      if (approved) {
        if (!hourlyRate) {
          const snapshot = snapshotSchema.parse(record.snapshot);
          const rate = await this.selectRate(
            db,
            record.ventureId,
            record.contributorId,
            new Date(snapshot.timeIn),
          );
          if (!rate)
            throw new ConflictException(
              'Configure a GHRR rate effective at Time In before approving credits.',
            );
          rateId = rate.id;
          hourlyRate = rate.hourlyRate;
        }
        status = 'APPROVED';
        await db.timeContribution.create({
          data: {
            verificationId: record.id,
            ventureId: record.ventureId,
            memberId: record.contributorId,
            credits: hourlyRate
              .mul(record.seconds)
              .div(3600)
              .toDecimalPlaces(8),
          },
        });
      }
      await db.workVerification.update({
        where: { id },
        data: { review, status, rateId, hourlyRate },
      });
      await this.notify(
        db,
        record.contributorId,
        actor.id,
        'work-decision:' + id + ':' + actor.id,
        actor.fullName +
          ' reviewed your shift: ' +
          input.decision.toLowerCase() +
          (input.reason ? '. ' + input.reason : ''),
      );
      return { id };
    });
  }

  async revise(
    actor: Member,
    id: string,
    input: z.infer<typeof RevisionInput>,
  ) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const record = await db.workVerification.findUnique({ where: { id } });
      if (!record || record.contributorId !== actor.id)
        throw new NotFoundException('Your verification was not found.');
      if (record.status === 'SUPERSEDED')
        throw new ConflictException(
          'This verification was superseded. Reload.',
        );
      const session = await db.workSession.findUniqueOrThrow({
        where: { id: record.sessionId },
      });
      const timeIn = new Date(input.timeIn);
      const timeOut = new Date(input.timeOut);
      if (timeOut <= timeIn || timeOut > new Date())
        throw new BadRequestException('Choose valid completed timestamps.');
      await this.validateStart(
        db,
        actor,
        input.ventureId,
        session.ventureId === input.ventureId ? session.projectId : null,
      );
      const overlap = await db.workSession.findFirst({
        where: {
          memberId: actor.id,
          id: { not: session.id },
          timeIn: { lt: timeOut },
          OR: [{ timeOut: null }, { timeOut: { gt: timeIn } }],
        },
      });
      if (overlap)
        throw new ConflictException(
          'Corrected times overlap another work session.',
        );
      await db.workVerification.update({
        where: { id },
        data: { status: 'SUPERSEDED' },
      });
      await db.timeContribution.updateMany({
        where: { verificationId: id, reversedAt: null },
        data: { reversedAt: new Date() },
      });
      await db.workSessionCorrection.create({
        data: {
          workSessionId: session.id,
          memberId: actor.id,
          previousTimeIn: session.timeIn,
          previousTimeOut: session.timeOut,
          newTimeIn: timeIn,
          newTimeOut: timeOut,
          reason: input.reason,
        },
      });
      const selectedRate = await this.selectRate(
        db,
        input.ventureId,
        actor.id,
        timeIn,
        input.ghrrRateId ??
          (session.ventureId === input.ventureId ? session.ghrrRateId : null),
      );
      const updated = await db.workSession.update({
        where: { id: session.id },
        data: {
          timeIn,
          timeOut,
          ventureId: input.ventureId,
          projectId:
            session.ventureId === input.ventureId ? session.projectId : null,
          summary: input.summary,
          ghrrRateId: selectedRate?.id ?? null,
          verificationContext: await this.verificationContext(
            db,
            input.ventureId,
            actor.id,
            timeIn,
          ),
        },
      });
      await this.createVerification(db, updated);
      await db.ventureAuditEvent.create({
        data: {
          ventureId: record.ventureId,
          actorMemberId: actor.id,
          action: 'WORK_VERIFICATION_SUPERSEDED',
          metadata: {
            verificationId: id,
            previousSummary: session.summary,
            previousVentureId: session.ventureId,
            nextVentureId: input.ventureId,
            reason: input.reason,
          },
        },
      });
      return { id };
    });
  }
}
