import { z } from 'zod';

export const GhrrInput = z
  .object({
    memberId: z.string().uuid(),
    effectiveFrom: z.string().datetime().optional(),
    roleName: z.string().trim().min(1).max(80).default('General'),
    marketMonthly: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/),
    actualMonthly: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/),
    multiplier: z.string().regex(/^\d{1,2}(\.\d{1,4})?$/),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (Number(value.actualMonthly) > Number(value.marketMonthly))
      ctx.addIssue({
        code: 'custom',
        message: 'Actual compensation cannot exceed market compensation.',
      });
    if (Number(value.multiplier) <= 0)
      ctx.addIssue({ code: 'custom', message: 'Multiplier must be positive.' });
  });
export const GhrrRate = GhrrInput.innerType().extend({
  annualHours: z.number().positive(),
  effectiveFrom: z.string().datetime(),
  id: z.string().uuid(),
  hourlyRate: z.string(),
  createdAt: z.string(),
});
export const GhrrView = z.object({
  rates: z.array(GhrrRate),
  members: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      roles: z.array(z.string()),
      schedule: z.array(z.object({ role: z.string(), minutes: z.number() })),
    }),
  ),
});
export const TimeInInput = z
  .object({
    ventureId: z.string().uuid(),
    projectId: z.string().uuid().nullable().default(null),
    acknowledgeReviews: z.boolean(),
    ghrrRateId: z.string().uuid().nullable().optional(),
  })
  .strict();
export const ReviewState = z.object({
  reviewers: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  decisions: z.array(
    z.object({
      memberId: z.string().uuid(),
      decision: z.enum(['APPROVED', 'REJECTED', 'CLARIFICATION']),
      reason: z.string(),
      at: z.string(),
    }),
  ),
});
export const ReviewInput = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED', 'CLARIFICATION']),
    reason: z.string().trim().max(2000),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.decision !== 'APPROVED' && input.reason.length < 3)
      ctx.addIssue({
        code: 'custom',
        message: 'Explain the rejection or clarification request.',
      });
  });
export const RevisionInput = z
  .object({
    ghrrRateId: z.string().uuid().nullable().optional(),
    summary: z.string().trim().min(10).max(2000),
    ventureId: z.string().uuid(),
    timeIn: z.string().datetime(),
    timeOut: z.string().datetime(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();
export const ReviewRecord = z.object({
  id: z.string(),
  sessionId: z.string(),
  ventureId: z.string(),
  ventureName: z.string(),
  contributorId: z.string(),
  contributorName: z.string(),
  projectName: z.string().nullable(),
  summary: z.string(),
  timeIn: z.string(),
  timeOut: z.string(),
  seconds: z.number(),
  status: z.string(),
  rate: z.string().nullable(),
  credits: z.string().nullable(),
  review: ReviewState,
});
export const ReviewInbox = z.object({
  assigned: z.array(ReviewRecord),
  own: z.array(ReviewRecord),
});
export const StartOptions = z.object({
  rates: z.array(
    z.object({
      id: z.string(),
      ventureId: z.string(),
      roleName: z.string(),
      hourlyRate: z.string(),
    }),
  ),
  ventures: z.array(z.object({ id: z.string(), name: z.string() })),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      ventureIds: z.array(z.string()),
    }),
  ),
});
export const IdResponse = z.object({ id: z.string() });
