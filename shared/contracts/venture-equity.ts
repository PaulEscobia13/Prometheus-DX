import { z } from 'zod';

const participant = z.object({
  id: z.string().uuid(),
  kind: z.enum(['member', 'venture']),
});
export const EquityPool = z.enum(['fixed', 'dynamic']);
export type EquityPoolType = z.infer<typeof EquityPool>;

const allocation = participant.extend({
  pool: EquityPool,

  basisPoints: z.number().int().min(1).max(10000),
});
export const EquityProposalRequest = z
  .object({
    baseId: z.string().uuid().nullable(),
    reason: z.string().trim().min(1).max(1000),
    allocations: z.array(allocation).min(1).max(100),
  })
  .strict()
  .superRefine(({ allocations }, ctx) => {
    if (
      allocations.reduce((total, row) => total + row.basisPoints, 0) !== 10000
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Allocations must total exactly 100.00%.',
      });
    if (
      new Set(allocations.map((row) => row.kind + row.id + row.pool)).size !==
      allocations.length
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Choose each participant only once per pool.',
      });
  });
export const EquityDecisionRequest = z
  .object({
    proposalId: z.string().uuid(),
    decision: z.enum(['approve', 'reject', 'withdraw']),
  })
  .strict();
const voter = z.object({ id: z.string().uuid(), name: z.string() });
export const EquityProposal = z.object({
  id: z.string().uuid(),
  baseId: z.string().uuid().nullable(),
  author: voter,
  reason: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  closedAt: z.string().optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn', 'expired']),
  allocations: z.array(allocation.extend({ name: z.string() })),
  voters: z.array(voter),
  votes: z.array(
    z.object({
      voterId: z.string().uuid(),
      decision: z.enum(['approve', 'reject']),
      at: z.string(),
    }),
  ),
});
const equityState = z.object({
  currentId: z.string().uuid().nullable(),
  proposals: z.array(EquityProposal),
});
export const EquityState = equityState.extend({
  proposals: z.array(
    EquityProposal.extend({
      allocations: z.array(
        allocation
          .extend({ name: z.string(), pool: EquityPool.optional() })
          .transform((row) => ({
            ...row,
            pool: row.pool ?? (row.kind === 'venture' ? 'fixed' : 'dynamic'),
          })),
      ),
    }),
  ),
});
export const EquityView = equityState.extend({
  participants: z.array(participant.extend({ name: z.string() })),
});
export type EquityProposalInput = z.infer<typeof EquityProposalRequest>;
export type EquityDecisionInput = z.infer<typeof EquityDecisionRequest>;
export type EquityProposalRecord = z.infer<typeof EquityProposal>;
