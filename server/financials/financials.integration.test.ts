import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import type { Member } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { FinancialsService } from './financials.service';
import {
  FinancialInput,
  FinancialView,
} from '../../shared/contracts/financial';

describe.runIf(process.env.RUN_DATABASE_INTEGRATION === '1')(
  'Phase 3 financial integrity',
  () => {
    const db = new PrismaService();
    const service = new FinancialsService(db);
    const prefix = 'phase3-' + randomUUID();
    let admin: Member, paul: Member, philip: Member, outsider: Member;
    const ventures: string[] = [];
    beforeAll(async () => {
      [admin, paul, philip, outsider] = await Promise.all(
        ['admin', 'paul', 'philip', 'outsider'].map((n) =>
          db.member.create({
            data: {
              fullName: n,
              email: `${prefix}-${n}@test.invalid`,
              status: 'ACTIVE',
              workspaceRole: n === 'admin' ? 'ADMINISTRATOR' : 'MEMBER',
            },
          }),
        ),
      );
    });
    afterAll(async () => {
      await db.notification.deleteMany({
        where: {
          recipientMemberId: {
            in: [admin, paul, philip, outsider]
              .filter(Boolean)
              .map((m) => m.id),
          },
        },
      });
      await db.cashContribution.deleteMany({
        where: { ventureId: { in: ventures } },
      });
      await db.cashClaim.deleteMany({ where: { ventureId: { in: ventures } } });
      await db.financialTransaction.deleteMany({
        where: { ventureId: { in: ventures } },
      });
      await db.financialEvidence.deleteMany({
        where: { ventureId: { in: ventures } },
      });
      await db.ventureAuditEvent.deleteMany({
        where: { ventureId: { in: ventures } },
      });
      await db.ventureMembership.deleteMany({
        where: { ventureId: { in: ventures } },
      });
      await db.venture.deleteMany({ where: { id: { in: ventures } } });
      await db.member.deleteMany({ where: { email: { startsWith: prefix } } });
      await db.$disconnect();
    });
    async function venture() {
      const v = await db.venture.create({
        data: { name: prefix, shortLabel: 'P3' },
      });
      ventures.push(v.id);
      await db.ventureMembership.createMany({
        data: [paul, philip].map((m) => ({
          ventureId: v.id,
          memberId: m.id,
          founder: true,
          joinedAt: new Date(Date.now() - 86400000),
        })),
      });
      return v.id;
    }
    const input = (
      kind:
        | 'DEPOSIT'
        | 'WITHDRAWAL'
        | 'PERSONAL_EXPENSE'
        | 'REIMBURSEMENT'
        | 'TRANSFER'
        | 'COMPANY_EXPENSE'
        | 'LOAN'
        | 'LOAN_REPAYMENT',
      amount = '10000',
    ) => ({
      requestId: randomUUID(),
      kind,
      amount,
      description: 'Documented financial transaction',
      reference: randomUUID(),
      occurredAt: new Date().toISOString(),
      claim: false,
    });
    async function evidence(v: string, member = paul) {
      return db.financialEvidence.create({
        data: {
          ventureId: v,
          uploaderId: member.id,
          path: randomUUID(),
          name: 'receipt.pdf',
          hash: randomUUID(),
        },
      });
    }
    async function expense(v: string, amount = '10000') {
      const e = await evidence(v);
      return service.record(paul, v, {
        ...input('PERSONAL_EXPENSE', amount),
        evidenceId: e.id,
        claim: true,
      });
    }
    async function approve(v: string, id: string) {
      const c = await db.cashClaim.findUniqueOrThrow({
        where: { transactionId: id },
      });
      await service.decide(philip, v, c.id, {
        decision: 'APPROVE',
        reason: 'Receipt and personal cash at risk verified.',
      });
      return c;
    }
    it('keeps precise wallets separate and never awards deposit or company-spending credits', async () => {
      const a = await venture(),
        b = await venture();
      await service.record(admin, a, input('DEPOSIT'));
      await service.record(admin, a, input('DEPOSIT', '0.10'));
      await service.record(admin, a, input('DEPOSIT', '0.20'));
      await service.record(admin, a, input('COMPANY_EXPENSE', '100'));
      const view = FinancialView.parse(await service.detail(paul, a));
      expect(view.balance).toBe('9900.30');
      expect(view.cashCredits).toBe('0.00');
      expect((await service.detail(admin, b)).balance).toBe('0.00');
      expect(view.transactions).toHaveLength(4);
    });
    it('edits wallet entries with a revision check and logs method reconciliation', async () => {
      const v = await venture();
      const entry = await service.record(admin, v, {
        ...input('DEPOSIT', '100'),
        paymentMethod: 'Cash',
      });
      const edit = {
        revision: 0,
        kind: 'DEPOSIT' as const,
        amount: '80',
        description: 'Corrected payment',
        category: 'Sales',
        paymentMethod: 'GCash' as const,
        occurredAt: new Date().toISOString(),
        reason: 'Corrected the payment method',
      };
      await expect(service.editEntry(paul, v, entry.id, edit)).rejects.toThrow(
        'Only admins',
      );
      await service.editEntry(admin, v, entry.id, edit);
      await expect(service.editEntry(admin, v, entry.id, edit)).rejects.toThrow(
        'entry changed',
      );
      const adjust = {
        requestId: randomUUID(),
        paymentMethod: 'GCash' as const,
        target: '75',
        reason: 'Counted actual GCash funds',
      };
      const first = await service.adjustBalance(admin, v, adjust);
      expect(await service.adjustBalance(admin, v, adjust)).toEqual(first);
      const view = await service.detail(admin, v);
      expect(view.methodBalances).toEqual({
        Cash: '0.00',
        GCash: '75.00',
        Unassigned: '0.00',
      });
      expect(view.balance).toBe('75.00');
      expect(view.cashCredits).toBe('0.00');
      expect(view.edits.map((e) => e.reason)).toEqual([
        adjust.reason,
        edit.reason,
      ]);
      expect(view.transactions.find((t) => t.id === entry.id)?.category).toBe(
        'Sales',
      );
    });

    it('enforces financial access, posting permissions and classification', async () => {
      const v = await venture();
      await expect(service.detail(outsider, v)).rejects.toThrow('not found');
      expect((await service.options(outsider)).ventures).toHaveLength(0);
      await service.record(paul, v, {
        ...input('DEPOSIT', '100'),
        kind: 'CLIENT_PAYMENT',
      });
      await service.record(paul, v, input('COMPANY_EXPENSE', '20'));
      expect((await service.detail(paul, v)).balance).toBe('80.00');
      await expect(service.record(paul, v, input('DEPOSIT'))).rejects.toThrow(
        'Only admins',
      );
      await expect(
        service.record(admin, v, { ...input('DEPOSIT'), claim: true }),
      ).rejects.toThrow('Only unreimbursed');
      await expect(
        service.record(admin, v, input('PERSONAL_EXPENSE')),
      ).rejects.toThrow('active founders');
      await expect(
        service.record(paul, v, {
          ...input('PERSONAL_EXPENSE'),
          reference: undefined,
          claim: true,
        }),
      ).resolves.toHaveProperty('id');
    });
    it('issues 40,000 credits once for 10,000 personal funds with independent concurrent review', async () => {
      const v = await venture();
      const t = await expense(v);
      expect((await service.detail(paul, v)).balance).toBe('0.00');
      const c = await db.cashClaim.findUniqueOrThrow({
        where: { transactionId: t.id },
      });
      await expect(
        service.decide(paul, v, c.id, {
          decision: 'APPROVE',
          reason: 'Own expense',
        }),
      ).rejects.toThrow('independent');
      await expect(
        service.decide(admin, v, c.id, {
          decision: 'APPROVE',
          reason: 'Admin is not a founder',
        }),
      ).rejects.toThrow('independent');
      const results = await Promise.allSettled([
        service.decide(philip, v, c.id, {
          decision: 'APPROVE',
          reason: 'Verified receipt',
        }),
        service.decide(philip, v, c.id, {
          decision: 'APPROVE',
          reason: 'Verified again',
        }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await db.cashContribution.count({ where: { ventureId: v } })).toBe(
        1,
      );
      expect((await service.detail(paul, v)).cashCredits).toBe('40000.00');
      expect(
        await db.notification.count({
          where: {
            recipientMemberId: philip.id,
            eventKey: `cash-review:${t.id}`,
          },
        }),
      ).toBe(1);
    });
    it('rejects duplicate economic references, receipts and cross-venture evidence', async () => {
      const v = await venture(),
        other = await venture();
      const e = await evidence(v);
      const body = {
        ...input('PERSONAL_EXPENSE'),
        reference: 'Receipt ABC 123',
        evidenceId: e.id,
      };
      await service.record(paul, v, body);
      await expect(
        service.record(paul, v, {
          ...body,
          requestId: randomUUID(),
          reference: 'different reference',
        }),
      ).rejects.toThrow('receipt is already');
      const e2 = await evidence(v);
      await expect(
        service.record(paul, v, {
          ...body,
          requestId: randomUUID(),
          reference: 'receipt abc 123',
          evidenceId: e2.id,
        }),
      ).rejects.toThrow('reference is already');
      await expect(
        service.record(paul, other, { ...body, requestId: randomUUID() }),
      ).rejects.toThrow('this venture');
      const copiedReceipt = await db.financialEvidence.create({
        data: {
          ventureId: other,
          uploaderId: paul.id,
          path: randomUUID(),
          name: 'copied.pdf',
          hash: e.hash,
        },
      });
      await expect(
        service.record(paul, other, {
          ...input('PERSONAL_EXPENSE'),
          evidenceId: copiedReceipt.id,
        }),
      ).rejects.toThrow('receipt is already');
    });
    it('handles reimbursement and both credit reversal directions without double counting', async () => {
      const v = await venture();
      await service.record(admin, v, input('DEPOSIT', '20000'));
      const t = await expense(v);
      await approve(v, t.id);
      await expect(
        service.record(admin, v, {
          ...input('REIMBURSEMENT', '5000'),
          sourceId: t.id,
        }),
      ).rejects.toThrow('full reimbursements');
      const reimbursement = await service.record(admin, v, {
        ...input('REIMBURSEMENT'),
        sourceId: t.id,
      });
      expect((await service.detail(paul, v)).cashCredits).toBe('0.00');
      expect((await service.detail(paul, v)).balance).toBe('10000.00');
      await expect(
        service.reverse(admin, v, t.id, {
          requestId: randomUUID(),
          reason: 'Correct expense',
        }),
      ).rejects.toThrow('linked reimbursements');
      await service.reverse(admin, v, reimbursement.id, {
        requestId: randomUUID(),
        reason: 'Reimbursement entered incorrectly',
      });
      expect((await service.detail(paul, v)).cashCredits).toBe('40000.00');
      await service.reverse(admin, v, t.id, {
        requestId: randomUUID(),
        reason: 'Expense entered incorrectly',
      });
      expect((await service.detail(paul, v)).cashCredits).toBe('0.00');
      expect((await service.detail(paul, v)).balance).toBe('20000.00');
      await expect(
        service.reverse(admin, v, t.id, {
          requestId: randomUUID(),
          reason: 'Duplicate reversal',
        }),
      ).rejects.toThrow('again');
    });
    it('cannot approve reimbursed pending claims and preserves rejection history', async () => {
      const v = await venture();
      await service.record(admin, v, input('DEPOSIT'));
      const t = await expense(v);
      await service.record(admin, v, {
        ...input('REIMBURSEMENT'),
        sourceId: t.id,
      });
      await expect(approve(v, t.id)).rejects.toThrow('Reimbursed');
      const c = await db.cashClaim.findUniqueOrThrow({
        where: { transactionId: t.id },
      });
      await service.decide(philip, v, c.id, {
        decision: 'REJECT',
        reason: 'Expense was reimbursed',
      });
      expect((await service.detail(philip, v)).cashCredits).toBe('0.00');
      expect(
        (await db.cashClaim.findUniqueOrThrow({ where: { id: c.id } }))
          .decisionReason,
      ).toBe('Expense was reimbursed');
    });
    it('posts and reverses both sides of transfers atomically and protects available balances', async () => {
      const a = await venture(),
        b = await venture();
      await service.record(admin, a, input('DEPOSIT', '5000'));
      const t = await service.record(admin, a, {
        ...input('TRANSFER', '2000'),
        destinationId: b,
      });
      expect((await service.detail(paul, a)).balance).toBe('3000.00');
      expect((await service.detail(paul, b)).balance).toBe('2000.00');
      await service.record(admin, b, input('WITHDRAWAL', '1500'));
      await expect(
        service.reverse(admin, a, t.id, {
          requestId: randomUUID(),
          reason: 'Undo transfer',
        }),
      ).rejects.toThrow('Insufficient');
      expect((await service.detail(paul, a)).balance).toBe('3000.00');
      await service.record(admin, b, input('DEPOSIT', '1500'));
      await service.reverse(admin, a, t.id, {
        requestId: randomUUID(),
        reason: 'Undo mistaken transfer',
      });
      expect((await service.detail(paul, a)).balance).toBe('5000.00');
      expect((await service.detail(paul, b)).balance).toBe('0.00');
      expect(
        await db.financialTransaction.count({
          where: {
            transferId: (
              await db.financialTransaction.findUniqueOrThrow({
                where: { id: t.id },
              })
            ).transferId,
            kind: 'REVERSAL',
          },
        }),
      ).toBe(2);
    });
    it('records founder loans and full repayment without credits and prevents repeated settlement', async () => {
      const v = await venture();
      const loan = await service.record(admin, v, {
        ...input('LOAN'),
        memberId: paul.id,
      });
      const repayment = await service.record(admin, v, {
        ...input('LOAN_REPAYMENT'),
        sourceId: loan.id,
      });
      expect((await service.detail(paul, v)).balance).toBe('0.00');
      expect((await service.detail(paul, v)).cashCredits).toBe('0.00');
      await expect(
        service.record(admin, v, {
          ...input('LOAN_REPAYMENT'),
          sourceId: loan.id,
        }),
      ).rejects.toThrow('already settled');
      await expect(
        service.reverse(admin, v, loan.id, {
          requestId: randomUUID(),
          reason: 'Correct loan',
        }),
      ).rejects.toThrow('linked');
      await service.reverse(admin, v, repayment.id, {
        requestId: randomUUID(),
        reason: 'Correct repayment',
      });
    });
    it('keeps posting retries idempotent and serializes competing withdrawals', async () => {
      const v = await venture();
      const body = input('DEPOSIT', '100');
      const [a, b] = await Promise.all([
        service.record(admin, v, body),
        service.record(admin, v, body),
      ]);
      expect(a.id).toBe(b.id);
      await expect(
        service.record(admin, v, { ...body, amount: '200' }),
      ).rejects.toThrow('different transaction');
      const results = await Promise.allSettled([
        service.record(admin, v, input('WITHDRAWAL', '75')),
        service.record(admin, v, input('WITHDRAWAL', '75')),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await service.detail(paul, v)).balance).toBe('25.00');
    });
    it('revalidates reviewers, blocks historical recognition and archived writes', async () => {
      const v = await venture();
      const e = await evidence(v);
      await expect(
        service.record(paul, v, {
          ...input('PERSONAL_EXPENSE'),
          evidenceId: e.id,
          occurredAt: new Date(Date.now() - 3 * 86400000).toISOString(),
        }),
      ).rejects.toThrow('Historical');
      const t = await expense(v);
      await db.ventureMembership.update({
        where: { ventureId_memberId: { ventureId: v, memberId: philip.id } },
        data: { endedAt: new Date() },
      });
      await expect(approve(v, t.id)).rejects.toThrow('not found');
      await db.venture.update({
        where: { id: v },
        data: { status: 'ARCHIVED' },
      });
      await expect(service.record(admin, v, input('DEPOSIT'))).rejects.toThrow(
        'read-only',
      );
      expect((await service.detail(admin, v)).balance).toBe('0.00');
    });
    it('validates amounts and rejects invalid uploads before storage', async () => {
      const v = await venture();
      for (const amount of ['-1', '0', 'NaN', '0.001', '1e3', '10000000000'])
        expect(
          FinancialInput.safeParse({ ...input('DEPOSIT'), amount }).success,
        ).toBe(false);
      await expect(
        service.upload(paul, v, {
          buffer: Buffer.from('not a receipt'),
          originalname: 'evil.html',
        }),
      ).rejects.toThrow('PDF');
      await expect(
        service.record(admin, v, {
          ...input('DEPOSIT'),
          occurredAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      ).rejects.toThrow('future');
    });
  },
);
