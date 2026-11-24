import { GhrrView } from '../../shared/contracts/work-contribution';
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../database/prisma.service';
import { WorkContributionsService } from './work-contributions.service';
import { WorkSessionsService } from './work-sessions.service';
import type { Member } from '@prisma/client';

describe.runIf(process.env.RUN_DATABASE_INTEGRATION === '1')(
  'Phase 2 verified work',
  () => {
    const db = new PrismaService();
    const contributions = new WorkContributionsService(db);
    const attendance = new WorkSessionsService(db, contributions);
    const prefix = 'phase2-' + randomUUID();
    let ventureId: string;
    let admin: Member;
    let paul: Member;
    let philip: Member;
    let third: Member;
    let outsider: Member;
    const start = () => ({
      ventureId,
      projectId: null,
      acknowledgeReviews: true,
    });
    beforeAll(async () => {
      const venture = await db.venture.create({
        data: { name: prefix, shortLabel: 'P2' },
      });
      ventureId = venture.id;
      [admin, paul, philip, third, outsider] = await Promise.all(
        ['admin', 'paul', 'philip', 'third', 'outsider'].map((name) =>
          db.member.create({
            data: {
              fullName: name,
              email: prefix + name + '@test.invalid',
              status: 'ACTIVE',
              workspaceRole: name === 'admin' ? 'ADMINISTRATOR' : 'MEMBER',
            },
          }),
        ),
      );
      await db.ventureMembership.createMany({
        data: [paul, philip, third].map((member) => ({
          ventureId,
          memberId: member.id,
          founder: true,
          roles: [],
          permissions: [],
          joinedAt: new Date(Date.now() - 30 * 86400000),
        })),
      });
      for (const member of [paul, philip, third]) {
        await db.memberSchedule.create({
          data: {
            memberId: member.id,
            targetWeeklyMinutes: 4500,
            blocks: {
              create: (
                [
                  { weekday: 'MONDAY', roleName: null },
                  { weekday: 'WEDNESDAY', roleName: 'CTO' },
                  { weekday: 'FRIDAY', roleName: 'DevOps' },
                ] as const
              ).flatMap(
                (entry, index) =>
                  [
                    {
                      ...entry,
                      ventureId,
                      startTime: new Date('1970-01-01T00:00Z'),
                      endTime: new Date('1970-01-01T00:00Z'),
                    },
                    {
                      ...entry,
                      weekday: (['TUESDAY', 'THURSDAY', 'SATURDAY'] as const)[
                        index
                      ],
                      ventureId,
                      startTime: new Date('1970-01-01T09:00Z'),
                      endTime: new Date('1970-01-01T10:00Z'),
                    },
                  ] as const,
              ),
            },
          },
        });
      }
      await contributions.saveRate(admin, ventureId, {
        memberId: paul.id,
        effectiveFrom: new Date(Date.now() - 20 * 86400000).toISOString(),
        marketMonthly: '65000',
        actualMonthly: '0',
        multiplier: '2',
      });
    });
    afterAll(async () => {
      await db.notification.deleteMany({
        where: {
          recipientMemberId: {
            in: [admin, paul, philip, third, outsider]
              .filter(Boolean)
              .map((member) => member.id),
          },
        },
      });
      await db.timeContribution.deleteMany({ where: { ventureId } });
      await db.workVerification.deleteMany({ where: { ventureId } });
      await db.workSessionCorrection.deleteMany({
        where: { memberId: paul?.id },
      });
      await db.workSession.deleteMany({ where: { ventureId } });
      await db.ghrrRate.deleteMany({ where: { ventureId } });
      await db.ventureAuditEvent.deleteMany({ where: { ventureId } });
      await db.ventureMembership.deleteMany({ where: { ventureId } });
      await db.member.deleteMany({ where: { email: { startsWith: prefix } } });
      await db.venture.deleteMany({ where: { id: ventureId } });
      await db.$disconnect();
    });

    it('uses the normal GHRR formula and restricts compensation settings', async () => {
      await expect(
        contributions.saveRate(admin, ventureId, {
          memberId: paul.id,
          roleName: 'Unscheduled role',
          marketMonthly: '65000',
          actualMonthly: '0',
          multiplier: '2',
        }),
      ).rejects.toThrow('Choose a role assigned');
      expect(
        GhrrView.parse(await contributions.rates(admin, ventureId)).rates[0]
          .hourlyRate,
      ).toBe('1200');
      expect((await contributions.rates(philip, ventureId)).rates).toHaveLength(
        0,
      );
      await expect(
        contributions.saveRate(paul, ventureId, {
          memberId: paul.id,
          effectiveFrom: new Date().toISOString(),
          marketMonthly: '1',
          actualMonthly: '0',
          multiplier: '2',
        }),
      ).rejects.toThrow('Only admins');
      await expect(contributions.rates(outsider, ventureId)).rejects.toThrow(
        'not found',
      );
    });

    it('requires venture membership and prevents concurrent timers', async () => {
      await expect(attendance.timeIn(outsider, start())).rejects.toThrow(
        'belong',
      );
      await expect(
        attendance.timeIn(paul, { ...start(), acknowledgeReviews: false }),
      ).rejects.toThrow('acknowledge');
      const attempts = await Promise.allSettled([
        attendance.timeIn(paul, start()),
        attendance.timeIn(paul, start()),
      ]);
      expect(
        attempts.filter((attempt) => attempt.status === 'fulfilled'),
      ).toHaveLength(1);
      await attendance.timeOut(paul, {
        summary: 'Completed the short test session.',
      });
    });

    it('preserves extended shifts and creates credits once after full quorum', async () => {
      const running = await attendance.timeIn(paul, start());
      const id = running.session!.id;
      await db.ventureMembership.update({
        where: { ventureId_memberId: { ventureId, memberId: philip.id } },
        data: { founder: false },
      });
      await db.workSession.update({
        where: { id },
        data: { timeIn: new Date(Date.now() - 17 * 3600000) },
      });
      await attendance.getCurrent(paul);
      await expect(
        attendance.timeOut(paul, {
          summary: 'Completed an extended delivery shift.',
        }),
      ).rejects.toThrow('correction');
      await attendance.continueSession(paul);
      const finished = await attendance.timeOut(paul, {
        summary: 'Completed an extended delivery shift.',
      });
      expect(finished.session!.durationSeconds).toBeGreaterThanOrEqual(
        17 * 3600,
      );
      const record = await db.workVerification.findFirstOrThrow({
        where: { sessionId: id },
      });
      expect(JSON.stringify(record.review)).toContain(philip.id);
      await db.ventureMembership.update({
        where: { ventureId_memberId: { ventureId, memberId: philip.id } },
        data: { founder: true },
      });
      await expect(
        contributions.decide(paul, record.id, {
          decision: 'APPROVED',
          reason: '',
        }),
      ).rejects.toThrow('independent');
      await expect(
        contributions.decide(outsider, record.id, {
          decision: 'APPROVED',
          reason: '',
        }),
      ).rejects.toThrow('independent');
      expect(
        (await contributions.inbox(philip)).assigned.some(
          (entry) => entry.id === record.id,
        ),
      ).toBe(true);
      const results = await Promise.allSettled([
        contributions.decide(philip, record.id, {
          decision: 'APPROVED',
          reason: '',
        }),
        contributions.decide(third, record.id, {
          decision: 'APPROVED',
          reason: '',
        }),
      ]);
      expect(results.every((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      await expect(
        contributions.decide(third, record.id, {
          decision: 'APPROVED',
          reason: '',
        }),
      ).rejects.toThrow('already');
      expect(
        await db.timeContribution.count({
          where: { verificationId: record.id },
        }),
      ).toBe(1);
      const credit = await db.timeContribution.findUniqueOrThrow({
        where: { verificationId: record.id },
      });
      expect(credit.credits.toString()).toBe('20400');
      const summary = (await contributions.inbox(paul)).own.find(
        (entry) => entry.id === record.id,
      );
      expect(summary?.credits).toBe('20400');

      await expect(
        contributions.saveRate(admin, ventureId, {
          memberId: paul.id,
          effectiveFrom: new Date(Date.now() - 18 * 3600000).toISOString(),
          marketMonthly: '78000',
          actualMonthly: '0',
          multiplier: '2',
        }),
      ).rejects.toThrow('overlaps');
      await contributions.revise(paul, record.id, {
        ventureId,
        timeIn: new Date(Date.now() - 17 * 3600000).toISOString(),
        timeOut: new Date(Date.now() - 1000).toISOString(),
        summary: 'Corrected delivery summary with supporting detail.',
        reason: 'Clarified work evidence.',
      });
      expect(
        (
          await db.timeContribution.findUniqueOrThrow({
            where: { verificationId: record.id },
          })
        ).reversedAt,
      ).not.toBeNull();
      const revised = await db.workVerification.findFirstOrThrow({
        where: { sessionId: id, status: 'PENDING' },
      });
      await contributions.decide(philip, revised.id, {
        decision: 'CLARIFICATION',
        reason: 'Please identify the delivered tasks.',
      });
      expect(
        (
          await db.workVerification.findUniqueOrThrow({
            where: { id: revised.id },
          })
        ).status,
      ).toBe('CLARIFICATION');
      await expect(
        contributions.decide(philip, revised.id, {
          decision: 'APPROVED',
          reason: '',
        }),
      ).rejects.toThrow('already');
      await contributions.decide(third, revised.id, {
        decision: 'REJECTED',
        reason: 'Insufficient evidence.',
      });
      expect(
        await db.timeContribution.count({
          where: { verificationId: revised.id },
        }),
      ).toBe(0);
      expect(
        (await db.workSession.findUniqueOrThrow({ where: { id } })).status,
      ).toBe('COMPLETED');
    });

    it('blocks credits when a GHRR rate is missing and preserves the pending vote', async () => {
      const running = await attendance.timeIn(philip, start());
      await attendance.timeOut(philip, {
        summary: 'Documented completed contribution for review.',
      });
      const record = await db.workVerification.findFirstOrThrow({
        where: { sessionId: running.session!.id },
      });
      await contributions.decide(paul, record.id, {
        decision: 'APPROVED',
        reason: '',
      });
      await expect(
        contributions.decide(third, record.id, {
          decision: 'APPROVED',
          reason: '',
        }),
      ).rejects.toThrow('GHRR');
      expect(
        (await contributions.inbox(third)).assigned.some(
          (entry) => entry.id === record.id,
        ),
      ).toBe(true);
      await contributions.saveRate(admin, ventureId, {
        memberId: philip.id,
        effectiveFrom: new Date(Date.now() - 86400000).toISOString(),
        marketMonthly: '58500',
        actualMonthly: '0',
        multiplier: '2',
      });
      await contributions.decide(third, record.id, {
        decision: 'APPROVED',
        reason: '',
      });
      expect(
        (
          await db.workVerification.findUniqueOrThrow({
            where: { id: record.id },
          })
        ).hourlyRate?.toString(),
      ).toBe('1080');
    });
    it('supports multiple role rates and captures one rate per shift', async () => {
      await db.ventureMembership.update({
        where: { ventureId_memberId: { ventureId, memberId: paul.id } },
        data: { roles: ['CTO', 'DEVOPS'] },
      });
      const effectiveFrom = new Date(Date.now() - 86400000).toISOString();
      const cto = await contributions.saveRate(admin, ventureId, {
        memberId: paul.id,
        roleName: 'CTO',
        effectiveFrom,
        marketMonthly: '78000',
        actualMonthly: '0',
        multiplier: '2',
      });
      const devops = await contributions.saveRate(admin, ventureId, {
        memberId: paul.id,
        roleName: 'DevOps',
        effectiveFrom,
        marketMonthly: '58500',
        actualMonthly: '0',
        multiplier: '2',
      });
      const options = await contributions.startOptions(paul);
      expect(options.rates.map((rate) => rate.roleName)).toEqual(
        expect.arrayContaining(['CTO', 'DevOps']),
      );
      await expect(attendance.timeIn(paul, start())).rejects.toThrow(
        'Choose the GHRR role',
      );
      await expect(
        attendance.timeIn(philip, { ...start(), ghrrRateId: cto.id }),
      ).rejects.toThrow('applicable GHRR');
      const running = await attendance.timeIn(paul, {
        ...start(),
        ghrrRateId: devops.id,
      });
      await attendance.timeOut(paul, {
        summary: 'Deployment reliability checks for DevOps.',
      });
      const record = await db.workVerification.findFirstOrThrow({
        where: { sessionId: running.session!.id },
      });
      expect(record.rateId).toBe(devops.id);
      expect(record.hourlyRate?.toString()).toBe('1080');
      await db.ventureMembership.update({
        where: { ventureId_memberId: { ventureId, memberId: paul.id } },
        data: { roles: ['CTO'] },
      });
      const remaining = await contributions.startOptions(paul);
      expect(
        remaining.rates
          .filter((rate) => rate.ventureId === ventureId)
          .map((rate) => rate.roleName),
      ).toEqual(['CTO']);
      await expect(
        contributions.selectRate(
          db,
          ventureId,
          paul.id,
          new Date(),
          devops.id,
          true,
        ),
      ).rejects.toThrow('applicable GHRR');
      expect(
        (
          await db.workVerification.findUniqueOrThrow({
            where: { id: record.id },
          })
        ).rateId,
      ).toBe(devops.id);
    });
  },
);
