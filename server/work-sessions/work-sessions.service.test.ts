import type { WorkContributionsService } from './work-contributions.service';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Member, WorkSession } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../database/prisma.service';
import { WorkSessionsService } from './work-sessions.service';

const contributions = {
  selectRate: vi.fn().mockResolvedValue(null),
  lock: vi.fn(),
  validateStart: vi.fn(),
  createVerification: vi.fn(),
  verificationContext: vi
    .fn()
    .mockResolvedValue({ founder: false, reviewers: [] }),
} as unknown as WorkContributionsService;
const startInput = {
  ventureId: '33333333-3333-4333-8333-333333333333',
  projectId: null,
  acknowledgeReviews: true,
};
const currentMember = { id: '11111111-1111-4111-8111-111111111111' } as Member;

const session = (overrides: Partial<WorkSession> = {}): WorkSession => ({
  id: '22222222-2222-4222-8222-222222222222',
  memberId: currentMember.id,
  timeIn: new Date('2026-09-18T00:00:00.000Z'),
  timeOut: null,
  ventureId: null,
  projectId: null,
  continuedAt: null,
  verificationContext: null,
  ghrrRateId: null,
  status: 'OPEN',
  summary: null,
  lastActivityAt: null,
  idleRemindedAt: null,
  createdAt: new Date('2026-09-18T00:00:00.000Z'),
  updatedAt: new Date('2026-09-18T00:00:00.000Z'),
  ...overrides,
});

describe('WorkSessionsService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-18T04:00:00.000Z'));
  });

  afterEach(() => vi.useRealTimers());

  it('denies Time In while an unresolved session exists', async () => {
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      workSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findFirst: vi.fn().mockResolvedValue(session()),
      },
    } as unknown as PrismaService;

    await expect(
      new WorkSessionsService(prisma, contributions).timeIn(
        currentMember,
        startInput,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows Time In with no planned schedule, including an unscheduled rest day', async () => {
    // Intentionally expose only WorkSession queries. A new schedule lookup
    // would fail this test rather than quietly blocking unscheduled work.
    const create = vi.fn().mockResolvedValue(session());
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      workSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findFirst: vi.fn().mockResolvedValue(null),
        create,
      },
      $transaction: vi.fn((callback) => callback({ workSession: { create } })),
    } as unknown as PrismaService;

    const result = await new WorkSessionsService(prisma, contributions).timeIn(
      currentMember,
      startInput,
    );

    expect(create).toHaveBeenCalledWith({
      data: {
        memberId: currentMember.id,
        timeIn: new Date('2026-09-18T04:00:00.000Z'),
        status: 'OPEN',
        ventureId: startInput.ventureId,
        projectId: null,
        ghrrRateId: null,
        verificationContext: { founder: false, reviewers: [] },
      },
    });
    expect(result.session).not.toBeNull();
  });

  it('atomically completes only the authenticated member active session', async () => {
    const completed = session({
      timeOut: new Date('2026-09-18T04:00:00.000Z'),
      status: 'COMPLETED',
    });
    const database = {
      workSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(completed),
      },
    };
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      workSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findFirst: vi.fn().mockResolvedValue(session()),
      },
      $transaction: vi.fn((callback) => callback(database)),
    } as unknown as PrismaService;

    const result = await new WorkSessionsService(prisma, contributions).timeOut(
      currentMember,
      { summary: 'Finished the sprint review.' },
    );

    expect(database.workSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          memberId: currentMember.id,
          status: 'OPEN',
          timeOut: null,
        }),
      }),
    );
    expect(result.session?.durationSeconds).toBe(14_400);
    expect(database.workSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          summary: 'Finished the sprint review.',
        }),
      }),
    );
  });

  it('marks stale open sessions for correction without closing them', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      workSession: { updateMany },
    } as unknown as PrismaService;

    await new WorkSessionsService(prisma, contributions).refreshStaleSessions(
      new Date('2026-09-18T20:00:00.000Z'),
      currentMember.id,
    );

    expect(updateMany).toHaveBeenCalledWith({
      where: {
        memberId: currentMember.id,
        status: 'OPEN',
        timeOut: null,
        timeIn: { lt: new Date('2026-09-18T04:00:00.000Z') },
        OR: [
          { continuedAt: null },
          { continuedAt: { lt: new Date('2026-09-18T04:00:00.000Z') } },
        ],
      },
      data: { status: 'NEEDS_CORRECTION' },
    });
  });

  it('denies correction of another member session regardless of role', async () => {
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      workSession: {
        findUnique: vi
          .fn()
          .mockResolvedValue(
            session({ memberId: '33333333-3333-4333-8333-333333333333' }),
          ),
      },
    } as unknown as PrismaService;

    await expect(
      new WorkSessionsService(prisma, contributions).correct(
        { ...currentMember, workspaceRole: 'ADMINISTRATOR' },
        session().id,
        {
          newTimeIn: '2026-09-18T00:00:00.000Z',
          newTimeOut: '2026-09-18T03:00:00.000Z',
          reason: 'Forgot to time out.',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("shares an active teammate's persisted weekly sessions with another member", async () => {
    const teammateId = '33333333-3333-4333-8333-333333333333';
    const findFirst = vi.fn().mockResolvedValue({ id: teammateId });
    const findMany = vi.fn().mockResolvedValue([
      session({
        memberId: teammateId,
        status: 'COMPLETED',
        timeOut: new Date('2026-09-18T02:00:00.000Z'),
      }),
    ]);
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      member: { findFirst },
      workSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany,
      },
    } as unknown as PrismaService;

    const result = await new WorkSessionsService(
      prisma,
      contributions,
    ).getMemberHistory(currentMember, teammateId, '2026-09-18');
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: teammateId, status: 'ACTIVE' },
      select: { id: true },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ memberId: teammateId }),
      }),
    );
    expect(result.totalDurationSeconds).toBe(7200);
    expect(result.sessions[0].memberId).toBe(teammateId);
  });

  it("does not share a deactivated or unknown teammate's detailed history", async () => {
    const findMany = vi.fn();
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      member: { findFirst: vi.fn().mockResolvedValue(null) },
      workSession: { findMany },
    } as unknown as PrismaService;
    await expect(
      new WorkSessionsService(prisma, contributions).getMemberHistory(
        currentMember,
        '33333333-3333-4333-8333-333333333333',
      ),
    ).rejects.toThrow('Active member not found.');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('includes sessions crossing into the selected week and clips the weekly total', async () => {
    const crossing = session({
      timeIn: new Date('2026-09-27T15:53:00.000Z'),
      timeOut: new Date('2026-09-27T18:34:00.000Z'),
      status: 'COMPLETED',
    });
    const findMany = vi.fn().mockResolvedValue([crossing]);
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      workSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany,
      },
    } as unknown as PrismaService;

    const result = await new WorkSessionsService(
      prisma,
      contributions,
    ).getHistory(currentMember, '2026-09-28');

    expect(findMany).toHaveBeenCalledWith({
      where: {
        memberId: currentMember.id,
        timeIn: { lt: new Date('2026-10-04T16:00:00.000Z') },
        OR: [
          { timeOut: { gt: new Date('2026-09-27T16:00:00.000Z') } },
          { timeOut: null },
        ],
      },
      orderBy: [{ timeIn: 'desc' }, { id: 'desc' }],
    });
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0].durationSeconds).toBe(9_660);
    expect(result.totalDurationSeconds).toBe(9_240);
  });

  it('keeps multiple weekly sessions separate and totals exact duration', async () => {
    const prisma = {
      workVerification: { findMany: vi.fn().mockResolvedValue([]) },
      workSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([
          session({
            id: '22222222-2222-4222-8222-222222222223',
            timeIn: new Date('2026-09-18T15:00:00.000Z'),
            timeOut: new Date('2026-09-18T17:00:00.000Z'),
            status: 'COMPLETED',
          }),
          session({
            timeOut: new Date('2026-09-18T01:30:00.000Z'),
            status: 'COMPLETED',
          }),
        ]),
      },
    } as unknown as PrismaService;

    const result = await new WorkSessionsService(
      prisma,
      contributions,
    ).getHistory(currentMember, '2026-09-18');

    expect(result.sessions).toHaveLength(2);
    expect(result.totalDurationSeconds).toBe(12_600);
  });
});
