import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type Member } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { z } from 'zod';
import {
  FinancialInput,
  FinancialDecision,
  FinancialReversal,
  EditableWalletKinds,
  WalletEntryEdit,
  WalletBalanceAdjustment,
} from '../../shared/contracts/financial';
import { PrismaService } from '../database/prisma.service';
import { serverEnvironment } from '../config/env';

function isEditableWalletEntry(entry: {
  kind: string;
  reversedAt: Date | null;
  reference: string;
}) {
  return (
    !entry.reversedAt &&
    !entry.reference.startsWith('Wallet adjustment ') &&
    EditableWalletKinds.some((kind) => kind === entry.kind)
  );
}
function walletEntrySnapshot(entry: {
  kind: string;
  amount: Prisma.Decimal;
  description: string;
  category: string | null;
  paymentMethod: string | null;
  occurredAt: Date;
}) {
  return [
    entry.kind,
    entry.amount.toFixed(2),
    entry.description,
    entry.category ?? 'Uncategorized',
    entry.paymentMethod ?? 'Unassigned',
    entry.occurredAt.toISOString(),
  ].join(' · ');
}
const zero = () => new Prisma.Decimal(0);
@Injectable()
export class FinancialsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  private async lock(db: Prisma.TransactionClient) {
    await db.$queryRaw`SELECT pg_advisory_xact_lock(165033, 1)::text`;
  }
  async access(
    db: Prisma.TransactionClient,
    actor: Member,
    ventureId: string,
    write = false,
  ) {
    const venture = await db.venture.findUnique({ where: { id: ventureId } });
    const membership = await db.ventureMembership.findUnique({
      where: { ventureId_memberId: { ventureId, memberId: actor.id } },
    });
    const founder = Boolean(
      membership?.founder &&
      !membership.endedAt &&
      membership.joinedAt <= new Date(),
    );
    if (
      actor.status !== 'ACTIVE' ||
      !venture ||
      (actor.workspaceRole !== 'ADMINISTRATOR' && !founder)
    )
      throw new NotFoundException('Financial account not found.');
    if (write && venture.status !== 'ACTIVE')
      throw new ConflictException('Archived venture accounts are read-only.');
    return { venture, founder, admin: actor.workspaceRole === 'ADMINISTRATOR' };
  }
  async options(actor: Member) {
    const ventures = await this.prisma.venture.findMany({
      where:
        actor.workspaceRole === 'ADMINISTRATOR'
          ? {}
          : {
              memberships: {
                some: {
                  memberId: actor.id,
                  founder: true,
                  endedAt: null,
                  joinedAt: { lte: new Date() },
                },
              },
            },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, status: true },
    });
    return { ventures };
  }
  private async audit(
    db: Prisma.TransactionClient,
    actor: Member,
    ventureId: string,
    action: string,
    metadata: Prisma.InputJsonObject,
  ) {
    await db.ventureAuditEvent.create({
      data: { ventureId, actorMemberId: actor.id, action, metadata },
    });
  }
  private async notify(
    db: Prisma.TransactionClient,
    recipients: string[],
    actor: Member,
    ventureId: string,
    key: string,
    message: string,
  ) {
    for (const recipientMemberId of recipients)
      await db.notification.upsert({
        where: {
          recipientMemberId_eventKey: { recipientMemberId, eventKey: key },
        },
        create: {
          recipientMemberId,
          actorMemberId: actor.id,
          eventKey: key,
          type: 'FINANCIAL_REVIEW',
          data: { ventureId, message },
        },
        update: {},
      });
  }
  private async balance(db: Prisma.TransactionClient, ventureId: string) {
    return (
      (
        await db.financialTransaction.aggregate({
          where: { ventureId },
          _sum: { walletDelta: true },
        })
      )._sum.walletDelta ?? zero()
    );
  }
  private async ensureFunds(
    db: Prisma.TransactionClient,
    ventureId: string,
    delta: Prisma.Decimal,
  ) {
    if ((await this.balance(db, ventureId)).plus(delta).isNegative())
      throw new ConflictException('Insufficient recorded wallet funds.');
  }
  private async methodBalance(
    db: Prisma.TransactionClient,
    ventureId: string,
    paymentMethod: string,
  ) {
    return (
      (
        await db.financialTransaction.aggregate({
          where: { ventureId, paymentMethod },
          _sum: { walletDelta: true },
        })
      )._sum.walletDelta ?? zero()
    );
  }

  async editEntry(
    actor: Member,
    ventureId: string,
    id: string,
    input: z.infer<typeof WalletEntryEdit>,
  ) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      if (!(await this.access(db, actor, ventureId, true)).admin)
        throw new ForbiddenException('Only admins can edit wallet entries.');
      const entry = await db.financialTransaction.findFirst({
        where: { id, ventureId },
      });
      if (!entry) throw new NotFoundException('Wallet entry not found.');
      if (!isEditableWalletEntry(entry))
        throw new ConflictException(
          'This transaction requires a reversal to correct.',
        );
      if (entry.revision !== input.revision)
        throw new ConflictException(
          'This entry changed. Refresh and reopen it.',
        );
      const occurredAt = new Date(input.occurredAt);
      if (occurredAt > new Date())
        throw new BadRequestException(
          'Transaction date cannot be in the future.',
        );
      const amount = new Prisma.Decimal(input.amount);
      const walletDelta = ['DEPOSIT', 'CLIENT_PAYMENT'].includes(input.kind)
        ? amount
        : amount.negated();
      await this.ensureFunds(
        db,
        ventureId,
        walletDelta.minus(entry.walletDelta),
      );
      const updated = await db.financialTransaction.update({
        where: { id },
        data: {
          amount,
          walletDelta,
          occurredAt,
          kind: input.kind,
          description: input.description,
          category: input.category,
          paymentMethod: input.paymentMethod,
          revision: { increment: 1 },
        },
      });
      await this.audit(db, actor, ventureId, 'WALLET_ENTRY_EDITED', {
        transactionId: id,
        reason: input.reason,
        before: walletEntrySnapshot(entry),
        after: walletEntrySnapshot(updated),
      });
      return { id };
    });
  }

  async adjustBalance(
    actor: Member,
    ventureId: string,
    body: z.infer<typeof WalletBalanceAdjustment>,
  ) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      if (!(await this.access(db, actor, ventureId, true)).admin)
        throw new ForbiddenException('Only admins can adjust wallet balances.');
      const reference =
        'Wallet adjustment ' +
        body.requestId +
        ' · ' +
        new Prisma.Decimal(body.target).toFixed(2);
      const prior = await db.financialTransaction.findUnique({
        where: {
          ventureId_requestId: { ventureId, requestId: body.requestId },
        },
      });
      if (prior) {
        if (
          prior.actorId !== actor.id ||
          prior.reference !== reference ||
          prior.paymentMethod !== body.paymentMethod ||
          prior.description !== body.reason
        )
          throw new ConflictException('Request already used.');
        return { id: prior.id };
      }
      const before = await this.methodBalance(
        db,
        ventureId,
        body.paymentMethod,
      );
      const delta = new Prisma.Decimal(body.target).minus(before);
      if (delta.isZero())
        throw new BadRequestException(
          'This balance already matches the ledger.',
        );
      await this.ensureFunds(db, ventureId, delta);
      const occurredAt = new Date();
      const entry = await db.financialTransaction.create({
        data: {
          ventureId,
          requestId: body.requestId,
          actorId: actor.id,
          kind: delta.isPositive() ? 'DEPOSIT' : 'WITHDRAWAL',
          amount: delta.abs(),
          walletDelta: delta,
          paymentMethod: body.paymentMethod,
          category: 'Balance adjustment',
          description: body.reason,
          reference,
          referenceKey: reference.toLowerCase(),
          occurredAt,
        },
      });
      await this.audit(db, actor, ventureId, 'WALLET_BALANCE_ADJUSTED', {
        transactionId: entry.id,
        method: body.paymentMethod,
        before: before.toFixed(2),
        after: new Prisma.Decimal(body.target).toFixed(2),
        reason: body.reason,
      });
      return { id: entry.id };
    });
  }

  async detail(actor: Member, ventureId: string) {
    return this.prisma.$transaction(
      async (db) => {
        const { venture, founder, admin } = await this.access(
          db,
          actor,
          ventureId,
        );
        const founders = await db.ventureMembership.findMany({
          where: {
            ventureId,
            founder: true,
            endedAt: null,
            joinedAt: { lte: new Date() },
            member: { status: 'ACTIVE' },
          },
          include: { member: true },
        });
        const transactions = await db.financialTransaction.findMany({
          where: { ventureId },
          orderBy: [
            { occurredAt: 'desc' },
            { createdAt: 'desc' },
            { id: 'desc' },
          ],
        });
        const editEvents = await db.ventureAuditEvent.findMany({
          where: {
            ventureId,
            action: { in: ['WALLET_ENTRY_EDITED', 'WALLET_BALANCE_ADJUSTED'] },
          },
          include: { actor: { select: { fullName: true } } },
          orderBy: { createdAt: 'desc' },
          take: 100,
        });
        const methodBalances = {
          Cash: zero(),
          GCash: zero(),
          Unassigned: zero(),
        };
        for (const transaction of transactions) {
          const method =
            transaction.paymentMethod === 'Cash' ||
            transaction.paymentMethod === 'GCash'
              ? transaction.paymentMethod
              : 'Unassigned';
          methodBalances[method] = methodBalances[method].plus(
            transaction.walletDelta,
          );
        }
        const claims = await db.cashClaim.findMany({ where: { ventureId } });
        const credits = await db.cashContribution.findMany({
          where: { ventureId },
          orderBy: { createdAt: 'desc' },
        });
        const ids = [
          ...new Set([
            ...transactions.flatMap((t) => [
              t.actorId,
              ...(t.memberId ? [t.memberId] : []),
            ]),
            ...claims.flatMap((c) => (c.reviewerId ? [c.reviewerId] : [])),
            ...credits.map((c) => c.memberId),
          ]),
        ];
        const members = await db.member.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        });
        const names = new Map(members.map((m) => [m.id, m.fullName]));
        const evidence = await db.financialEvidence.findMany({
          where: { ventureId },
          select: { id: true, name: true },
        });
        const files = new Map(evidence.map((e) => [e.id, e.name]));
        return {
          venture: {
            id: venture.id,
            name: venture.name,
            status: venture.status,
          },
          canPost: admin && venture.status === 'ACTIVE',
          canClaim: founder && venture.status === 'ACTIVE',
          members: founders.map((f) => ({
            id: f.memberId,
            name: f.member.fullName,
          })),
          methodBalances: {
            Cash: methodBalances.Cash.toFixed(2),
            GCash: methodBalances.GCash.toFixed(2),
            Unassigned: methodBalances.Unassigned.toFixed(2),
          },
          edits: editEvents.flatMap((event) => {
            const data = event.metadata;
            if (
              !data ||
              typeof data !== 'object' ||
              Array.isArray(data) ||
              typeof data.before !== 'string' ||
              typeof data.after !== 'string' ||
              typeof data.reason !== 'string'
            )
              return [];
            return [
              {
                id: event.id,
                actorName: event.actor?.fullName ?? 'Former member',
                createdAt: event.createdAt.toISOString(),
                reason: data.reason,
                before: [data.method, data.before].filter(Boolean).join(' · '),
                after: [data.method, data.after].filter(Boolean).join(' · '),
              },
            ];
          }),
          balance: transactions
            .reduce((s, t) => s.plus(t.walletDelta), zero())
            .toFixed(2),
          inflows: transactions
            .reduce(
              (s, t) =>
                t.walletDelta.isPositive() ? s.plus(t.walletDelta) : s,
              zero(),
            )
            .toFixed(2),
          outflows: transactions
            .reduce(
              (s, t) =>
                t.walletDelta.isNegative() ? s.minus(t.walletDelta) : s,
              zero(),
            )
            .toFixed(2),
          cashCredits: credits
            .reduce((s, c) => s.plus(c.credits), zero())
            .toFixed(2),
          transactions: transactions.map((t) => {
            const c = claims.find((c) => c.transactionId === t.id);
            return {
              id: t.id,
              kind: t.kind,
              amount: t.amount.toFixed(2),
              walletDelta: t.walletDelta.toFixed(2),
              paymentMethod: t.paymentMethod,
              category: t.category,
              revision: t.revision,
              canEdit:
                admin &&
                venture.status === 'ACTIVE' &&
                isEditableWalletEntry(t),
              description: t.description,
              reference: t.reference,
              occurredAt: t.occurredAt.toISOString(),
              createdAt: t.createdAt.toISOString(),
              sourceId: t.sourceId,
              transferId: t.transferId,
              reversedAt: t.reversedAt?.toISOString() ?? null,
              evidenceId: t.evidenceId,
              evidenceName: t.evidenceId
                ? (files.get(t.evidenceId) ?? 'Receipt')
                : null,
              actorName: names.get(t.actorId) ?? 'Former member',
              memberName: t.memberId
                ? (names.get(t.memberId) ?? 'Former member')
                : null,
              claim: c
                ? {
                    id: c.id,
                    status: c.status,
                    decisionReason: c.decisionReason,
                    reviewerName: c.reviewerId
                      ? (names.get(c.reviewerId) ?? 'Former member')
                      : null,
                    canReview:
                      founder &&
                      c.memberId !== actor.id &&
                      c.reviewerIds.includes(actor.id) &&
                      c.status === 'PENDING' &&
                      !t.reversedAt &&
                      venture.status === 'ACTIVE',
                  }
                : null,
            };
          }),
          credits: credits.map((c) => ({
            id: c.id,
            transactionId: c.transactionId,
            memberName: names.get(c.memberId) ?? 'Former member',
            credits: c.credits.toFixed(2),
            createdAt: c.createdAt.toISOString(),
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async record(
    actor: Member,
    ventureId: string,
    raw: z.input<typeof FinancialInput>,
  ) {
    const parsed = FinancialInput.parse(raw);
    const body = {
      ...parsed,
      reference: parsed.reference ?? `Entry ${parsed.requestId}`,
    };
    if (new Date(body.occurredAt) > new Date())
      throw new BadRequestException(
        'Transaction date cannot be in the future.',
      );
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const a = await this.access(db, actor, ventureId, true);
      const prior = await db.financialTransaction.findUnique({
        where: {
          ventureId_requestId: { ventureId, requestId: body.requestId },
        },
      });
      if (prior) {
        if (prior.actorId !== actor.id)
          throw new ConflictException('Request already used.');
        const priorClaim = await db.cashClaim.findUnique({
          where: { transactionId: prior.id },
        });
        const paired = prior.transferId
          ? await db.financialTransaction.findFirst({
              where: { transferId: prior.transferId, kind: 'TRANSFER_IN' },
            })
          : null;
        if (
          Boolean(priorClaim) !== body.claim ||
          prior.sourceId !== (body.sourceId ?? null) ||
          (paired?.ventureId ?? null) !== (body.destinationId ?? null) ||
          (['FOUNDER_FUNDING', 'LOAN'].includes(prior.kind) &&
            prior.memberId !== (body.memberId ?? null)) ||
          prior.kind !== body.kind ||
          prior.paymentMethod !== (body.paymentMethod ?? null) ||
          prior.category !== (body.category || null) ||
          !prior.amount.equals(body.amount) ||
          prior.reference !== body.reference ||
          prior.description !== body.description ||
          prior.occurredAt.toISOString() !== body.occurredAt ||
          prior.evidenceId !== (body.evidenceId ?? null)
        )
          throw new ConflictException(
            'Request already used for a different transaction.',
          );
        return { id: prior.id };
      }
      const founderWalletEntry =
        a.founder && ['CLIENT_PAYMENT', 'COMPANY_EXPENSE'].includes(body.kind);
      if (
        body.kind === 'PERSONAL_EXPENSE'
          ? !a.founder
          : !a.admin && !founderWalletEntry
      )
        throw new ForbiddenException(
          body.kind === 'PERSONAL_EXPENSE'
            ? 'Only active founders can record personal cash spending.'
            : 'Only admins can post company wallet movements.',
        );
      if (body.claim && body.kind !== 'PERSONAL_EXPENSE')
        throw new BadRequestException(
          'Only unreimbursed personal expenses can request cash credits.',
        );
      const referenceKey = body.reference
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
      if (
        await db.financialTransaction.findFirst({
          where: { ventureId, reversedAt: null, referenceKey },
        })
      )
        throw new ConflictException(
          'This financial reference is already recorded.',
        );
      if (body.evidenceId) {
        const e = await db.financialEvidence.findFirst({
          where: { id: body.evidenceId, ventureId },
        });
        if (!e || (!a.admin && e.uploaderId !== actor.id))
          throw new BadRequestException(
            'Choose your receipt from this venture.',
          );
        const sameReceipts = await db.financialEvidence.findMany({
          where: { hash: e.hash },
          select: { id: true },
        });
        if (
          await db.financialTransaction.findFirst({
            where: {
              evidenceId: { in: sameReceipts.map((r) => r.id) },
              reversedAt: null,
            },
          })
        )
          throw new ConflictException('This receipt is already recorded.');
      }
      let fundingMember: string | null = null;
      if (['FOUNDER_FUNDING', 'LOAN'].includes(body.kind)) {
        const m = body.memberId
          ? await db.ventureMembership.findUnique({
              where: {
                ventureId_memberId: { ventureId, memberId: body.memberId },
              },
              include: { member: true },
            })
          : null;
        if (
          !m?.founder ||
          m.endedAt ||
          m.joinedAt > new Date() ||
          m.member.status !== 'ACTIVE'
        )
          throw new BadRequestException(
            'Choose an active founder for this funding or loan.',
          );
        fundingMember = m.memberId;
      } else if (body.memberId)
        throw new BadRequestException(
          'A funding member is only used for founder funding and loans.',
        );
      if (body.kind === 'PERSONAL_EXPENSE') {
        const membership = await db.ventureMembership.findUniqueOrThrow({
          where: { ventureId_memberId: { ventureId, memberId: actor.id } },
        });
        if (new Date(body.occurredAt) < membership.joinedAt)
          throw new BadRequestException(
            'Historical spending before venture admission requires a separately approved policy.',
          );
      }
      const amount = new Prisma.Decimal(body.amount);
      const delta = [
        'DEPOSIT',
        'CLIENT_PAYMENT',
        'FOUNDER_FUNDING',
        'LOAN',
      ].includes(body.kind)
        ? amount
        : body.kind === 'PERSONAL_EXPENSE'
          ? zero()
          : amount.negated();
      let source: Awaited<
        ReturnType<typeof db.financialTransaction.findUnique>
      > = null;
      if (['REIMBURSEMENT', 'LOAN_REPAYMENT'].includes(body.kind)) {
        source = body.sourceId
          ? await db.financialTransaction.findUnique({
              where: { id: body.sourceId },
            })
          : null;
        if (
          !source ||
          source.ventureId !== ventureId ||
          source.reversedAt ||
          source.kind !==
            (body.kind === 'REIMBURSEMENT' ? 'PERSONAL_EXPENSE' : 'LOAN')
        )
          throw new BadRequestException(
            'Select an active expense or loan in this venture.',
          );
        if (new Date(body.occurredAt) < source.occurredAt)
          throw new BadRequestException(
            'Settlement cannot precede the original transaction.',
          );
        if (!amount.equals(source.amount))
          throw new BadRequestException(
            'Only full reimbursements and loan repayments are supported.',
          );
        if (
          await db.financialTransaction.findFirst({
            where: { sourceId: source.id, kind: body.kind, reversedAt: null },
          })
        )
          throw new ConflictException('This item is already settled.');
      } else if (body.sourceId)
        throw new BadRequestException(
          'Source is only used for reimbursement or loan repayment.',
        );
      let destination: string | null = null;
      if (body.kind === 'TRANSFER') {
        if (!body.destinationId || body.destinationId === ventureId)
          throw new BadRequestException(
            'Choose a different destination venture.',
          );
        await this.access(db, actor, body.destinationId, true);
        destination = body.destinationId;
      } else if (body.destinationId)
        throw new BadRequestException(
          'Destination is only used for transfers.',
        );
      await this.ensureFunds(db, ventureId, delta);
      const reviewers = body.claim
        ? await db.ventureMembership.findMany({
            where: {
              ventureId,
              founder: true,
              endedAt: null,
              joinedAt: { lte: new Date() },
              memberId: { not: actor.id },
              member: { status: 'ACTIVE' },
            },
            select: { memberId: true },
          })
        : [];
      if (body.claim && !reviewers.length)
        throw new ConflictException(
          'An independent active founder is required to review this claim.',
        );
      const transferId = destination ? randomUUID() : null;
      const tx = await db.financialTransaction.create({
        data: {
          ventureId,
          requestId: body.requestId,
          actorId: actor.id,
          memberId:
            body.kind === 'PERSONAL_EXPENSE'
              ? actor.id
              : (source?.memberId ?? fundingMember),
          kind: body.kind,
          amount,
          walletDelta: delta,
          paymentMethod: body.paymentMethod,
          category: body.category || null,
          description: body.description,
          reference: body.reference,
          referenceKey,
          evidenceId: body.evidenceId,
          sourceId: source?.id,
          transferId,
          occurredAt: new Date(body.occurredAt),
        },
      });
      if (destination)
        await db.financialTransaction.create({
          data: {
            ventureId: destination,
            requestId: body.requestId,
            actorId: actor.id,
            kind: 'TRANSFER_IN',
            amount,
            walletDelta: amount,
            paymentMethod: body.paymentMethod,
            category: body.category || null,
            description: body.description,
            reference: `Transfer ${transferId}`,
            referenceKey: `transfer:${transferId}`,
            transferId,
            occurredAt: tx.occurredAt,
          },
        });
      if (body.claim) {
        await db.cashClaim.create({
          data: {
            transactionId: tx.id,
            ventureId,
            memberId: actor.id,
            reviewerIds: reviewers.map((r) => r.memberId),
          },
        });
        await this.notify(
          db,
          reviewers.map((r) => r.memberId),
          actor,
          ventureId,
          `cash-review:${tx.id}`,
          `${actor.fullName} submitted a personal cash expense for ${a.venture.name}.`,
        );
      }
      if (source && body.kind === 'REIMBURSEMENT') {
        const credit = await db.cashContribution.findUnique({
          where: { transactionId: source.id },
        });
        if (credit)
          await db.cashContribution.create({
            data: {
              transactionId: tx.id,
              ventureId,
              memberId: credit.memberId,
              credits: credit.credits.negated(),
            },
          });
      }
      await this.audit(db, actor, ventureId, 'FINANCIAL_TRANSACTION_RECORDED', {
        transactionId: tx.id,
        kind: body.kind,
        transferId,
      });
      if (destination)
        await this.audit(
          db,
          actor,
          destination,
          'FINANCIAL_TRANSFER_RECEIVED',
          { transactionId: tx.id, transferId },
        );
      return { id: tx.id };
    });
  }
  async decide(
    actor: Member,
    ventureId: string,
    claimId: string,
    body: z.infer<typeof FinancialDecision>,
  ) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const a = await this.access(db, actor, ventureId, true);
      const claim = await db.cashClaim.findFirst({
        where: { id: claimId, ventureId },
      });
      if (!claim) throw new NotFoundException('Claim not found.');
      if (
        !a.founder ||
        claim.memberId === actor.id ||
        !claim.reviewerIds.includes(actor.id)
      )
        throw new ForbiddenException(
          'Only an assigned independent active founder may review this claim.',
        );
      if (claim.status !== 'PENDING')
        throw new ConflictException('This claim has already been decided.');
      const tx = await db.financialTransaction.findUniqueOrThrow({
        where: { id: claim.transactionId },
      });
      if (tx.reversedAt)
        throw new ConflictException('This transaction was reversed.');
      if (
        body.decision === 'APPROVE' &&
        (await db.financialTransaction.findFirst({
          where: { sourceId: tx.id, kind: 'REIMBURSEMENT', reversedAt: null },
        }))
      )
        throw new ConflictException(
          'Reimbursed spending cannot earn cash-at-risk credits.',
        );
      const contributor = await db.ventureMembership.findUnique({
        where: { ventureId_memberId: { ventureId, memberId: claim.memberId } },
        include: { member: true },
      });
      if (
        body.decision === 'APPROVE' &&
        (!contributor?.founder ||
          contributor.endedAt ||
          contributor.member.status !== 'ACTIVE')
      )
        throw new ConflictException(
          'The contributor must still be an active venture founder.',
        );
      await db.cashClaim.update({
        where: { id: claimId },
        data: {
          status: body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          reviewerId: actor.id,
          decisionReason: body.reason,
          decidedAt: new Date(),
        },
      });
      if (body.decision === 'APPROVE')
        await db.cashContribution.create({
          data: {
            transactionId: tx.id,
            ventureId,
            memberId: claim.memberId,
            credits: tx.amount.mul(4),
          },
        });
      await this.notify(
        db,
        [claim.memberId],
        actor,
        ventureId,
        `cash-decision:${claim.id}`,
        `Your cash claim for ${a.venture.name} was ${body.decision === 'APPROVE' ? 'approved' : 'rejected'}.`,
      );
      await this.audit(db, actor, ventureId, 'CASH_CLAIM_' + body.decision, {
        claimId,
        transactionId: tx.id,
        reason: body.reason,
      });
      return { id: claimId };
    });
  }
  async reverse(
    actor: Member,
    ventureId: string,
    id: string,
    body: z.infer<typeof FinancialReversal>,
  ) {
    return this.prisma.$transaction(async (db) => {
      await this.lock(db);
      const a = await this.access(db, actor, ventureId, true);
      if (!a.admin)
        throw new ForbiddenException(
          'Only admins can reverse financial records.',
        );
      const prior = await db.financialTransaction.findUnique({
        where: {
          ventureId_requestId: { ventureId, requestId: body.requestId },
        },
      });
      if (prior) {
        if (prior.sourceId !== id || prior.actorId !== actor.id)
          throw new ConflictException('Request already used.');
        return { id: prior.id };
      }
      const tx = await db.financialTransaction.findFirst({
        where: { id, ventureId },
      });
      if (!tx) throw new NotFoundException('Transaction not found.');
      if (tx.reversedAt || tx.kind === 'REVERSAL')
        throw new ConflictException('This record cannot be reversed again.');
      const group = tx.transferId
        ? await db.financialTransaction.findMany({
            where: { transferId: tx.transferId, kind: { not: 'REVERSAL' } },
          })
        : [tx];
      for (const original of group) {
        await this.access(db, actor, original.ventureId, true);
        if (
          await db.financialTransaction.findFirst({
            where: {
              sourceId: original.id,
              kind: { not: 'REVERSAL' },
              reversedAt: null,
            },
          })
        )
          throw new ConflictException(
            'Reverse linked reimbursements or repayments first.',
          );
        await this.ensureFunds(
          db,
          original.ventureId,
          original.walletDelta.negated(),
        );
        const reversal = await db.financialTransaction.create({
          data: {
            ventureId: original.ventureId,
            requestId: body.requestId,
            actorId: actor.id,
            memberId: original.memberId,
            kind: 'REVERSAL',
            amount: original.amount,
            walletDelta: original.walletDelta.negated(),
            paymentMethod: original.paymentMethod,
            category: original.category,
            description: body.reason,
            reference: `Reversal ${original.id}`,
            referenceKey: `reversal:${original.id}`,
            sourceId: original.id,
            transferId: original.transferId,
            occurredAt: new Date(),
          },
        });
        await db.financialTransaction.update({
          where: { id: original.id },
          data: { reversedAt: new Date() },
        });
        await db.cashClaim.updateMany({
          where: { transactionId: original.id },
          data: { status: 'REVERSED' },
        });
        const credit = await db.cashContribution.findUnique({
          where: { transactionId: original.id },
        });
        if (credit)
          await db.cashContribution.create({
            data: {
              transactionId: reversal.id,
              ventureId: original.ventureId,
              memberId: credit.memberId,
              credits: credit.credits.negated(),
            },
          });
        await this.audit(
          db,
          actor,
          original.ventureId,
          'FINANCIAL_TRANSACTION_REVERSED',
          {
            transactionId: original.id,
            reversalId: reversal.id,
            reason: body.reason,
          },
        );
      }
      return { id };
    });
  }
  private storage() {
    if (
      !serverEnvironment.supabaseUrl ||
      !serverEnvironment.supabaseServiceRoleKey
    )
      throw new ServiceUnavailableException(
        'Private receipt storage is not configured.',
      );
    return createClient(
      serverEnvironment.supabaseUrl,
      serverEnvironment.supabaseServiceRoleKey,
      { auth: { persistSession: false, autoRefreshToken: false } },
    ).storage;
  }
  async upload(
    actor: Member,
    ventureId: string,
    file?: { buffer: Buffer; originalname: string },
  ) {
    await this.access(this.prisma, actor, ventureId, true);
    if (
      !file ||
      file.buffer.length === 0 ||
      file.buffer.length > 5 * 1024 * 1024
    )
      throw new BadRequestException('Choose a receipt up to 5 MB.');
    const b = file.buffer;
    const mime =
      b.subarray(0, 5).toString() === '%PDF-'
        ? 'application/pdf'
        : b
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? 'image/png'
          : b[0] === 255 && b[1] === 216 && b[2] === 255
            ? 'image/jpeg'
            : null;
    if (!mime)
      throw new BadRequestException('Receipts must be PDF, PNG or JPEG.');
    const hash = createHash('sha256').update(b).digest('hex');
    const previous = await this.prisma.financialEvidence.findUnique({
      where: { ventureId_hash: { ventureId, hash } },
    });
    if (previous) {
      if (
        previous.uploaderId !== actor.id &&
        actor.workspaceRole !== 'ADMINISTRATOR'
      )
        throw new ConflictException(
          'This receipt was already uploaded by another member.',
        );
      return { id: previous.id };
    }
    const storage = this.storage();
    const bucket = 'financial-receipts';
    const { data: bucketData } = await storage.getBucket(bucket);
    if (bucketData?.public)
      throw new ServiceUnavailableException('Receipt storage must be private.');
    if (!bucketData) {
      const { error } = await storage.createBucket(bucket, {
        public: false,
        fileSizeLimit: 5 * 1024 * 1024,
        allowedMimeTypes: ['application/pdf', 'image/png', 'image/jpeg'],
      });
      if (error && !/already exists/i.test(error.message))
        throw new ServiceUnavailableException(
          'Receipt storage is unavailable.',
        );
    }
    const path = `${ventureId}/${randomUUID()}`;
    const { error } = await storage
      .from(bucket)
      .upload(path, b, { contentType: mime, upsert: false });
    if (error)
      throw new ServiceUnavailableException('Receipt could not be uploaded.');
    try {
      return await this.prisma.financialEvidence.create({
        data: {
          ventureId,
          uploaderId: actor.id,
          path,
          name:
            file.originalname.replace(/[\\/\x00-\x1f]/g, '').slice(0, 180) ||
            'Receipt',
          hash,
        },
        select: { id: true },
      });
    } catch (error) {
      await storage.from(bucket).remove([path]);
      throw error;
    }
  }
  async evidence(actor: Member, ventureId: string, id: string) {
    await this.access(this.prisma, actor, ventureId);
    const file = await this.prisma.financialEvidence.findFirst({
      where: { id, ventureId },
    });
    if (!file) throw new NotFoundException('Receipt not found.');
    const attached = await this.prisma.financialTransaction.findFirst({
      where: { evidenceId: id, ventureId },
    });
    if (!attached && file.uploaderId !== actor.id)
      throw new NotFoundException('Receipt not found.');
    const { data, error } = await this.storage()
      .from('financial-receipts')
      .createSignedUrl(file.path, 60, { download: file.name });
    if (error || !data)
      throw new ServiceUnavailableException('Receipt could not be opened.');
    return { url: data.signedUrl };
  }
}
