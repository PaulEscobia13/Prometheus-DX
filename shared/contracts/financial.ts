import { z } from 'zod';
export const Money = z
  .string()
  .regex(
    /^(0|[1-9]\d{0,9})(\.\d{1,2})?$/,
    'Use a positive PHP amount with at most two decimal places.',
  )
  .refine((v) => Number(v) > 0, 'Amount must be greater than zero.');
export const FinancialKind = z.enum([
  'DEPOSIT',
  'WITHDRAWAL',
  'CLIENT_PAYMENT',
  'FOUNDER_FUNDING',
  'LOAN',
  'LOAN_REPAYMENT',
  'COMPANY_EXPENSE',
  'PERSONAL_EXPENSE',
  'REIMBURSEMENT',
  'TRANSFER',
  'TRANSFER_IN',
  'REVERSAL',
]);
export const PaymentMethod = z.enum(['Cash', 'GCash']);
const Category = z.string().trim().max(80);
export const EditableWalletKinds = [
  'DEPOSIT',
  'CLIENT_PAYMENT',
  'WITHDRAWAL',
  'COMPANY_EXPENSE',
] as const;
export const WalletEntryEdit = z
  .object({
    revision: z.number().int().nonnegative(),
    kind: z.enum(EditableWalletKinds),
    amount: Money,
    description: z.string().trim().min(5).max(2000),
    category: Category.nullable(),
    paymentMethod: PaymentMethod.nullable(),
    occurredAt: z.string().datetime(),
    reason: z.string().trim().min(5).max(2000),
  })
  .strict();
export const WalletBalanceAdjustment = z
  .object({
    requestId: z.string().uuid(),
    paymentMethod: PaymentMethod,
    target: z
      .string()
      .regex(
        /^(0|[1-9]\d{0,9})(\.\d{1,2})?$/,
        'Enter a PHP balance with up to two decimal places.',
      ),
    reason: z.string().trim().min(5).max(2000),
  })
  .strict();
export const FinancialInput = z
  .object({
    paymentMethod: PaymentMethod.nullable().optional(),
    category: Category.nullable().optional(),
    requestId: z.string().uuid(),
    kind: FinancialKind.exclude(['TRANSFER_IN', 'REVERSAL']),
    amount: Money,
    description: z.string().trim().min(5).max(2000),
    reference: z.string().trim().min(3).max(120).optional(),
    memberId: z.string().uuid().nullable().optional(),
    evidenceId: z.string().uuid().nullable().optional(),
    sourceId: z.string().uuid().nullable().optional(),
    destinationId: z.string().uuid().nullable().optional(),
    claim: z.boolean().default(false),
    occurredAt: z.string().datetime(),
  })
  .strict();
export const FinancialDecision = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reason: z.string().trim().min(5).max(2000),
  })
  .strict();
export const FinancialReversal = z
  .object({
    requestId: z.string().uuid(),
    reason: z.string().trim().min(5).max(2000),
  })
  .strict();
export const FinancialOptions = z.object({
  ventures: z.array(
    z.object({ id: z.string().uuid(), name: z.string(), status: z.string() }),
  ),
});
const Tx = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  amount: z.string(),
  walletDelta: z.string(),
  paymentMethod: PaymentMethod.nullable().optional(),
  category: z.string().nullable().optional(),
  revision: z.number().optional(),
  canEdit: z.boolean().optional(),
  description: z.string(),
  reference: z.string(),
  occurredAt: z.string(),
  createdAt: z.string(),
  actorName: z.string(),
  memberName: z.string().nullable(),
  sourceId: z.string().nullable(),
  transferId: z.string().nullable(),
  reversedAt: z.string().nullable(),
  evidenceId: z.string().nullable(),
  evidenceName: z.string().nullable(),
  claim: z
    .object({
      id: z.string().uuid(),
      status: z.string(),
      canReview: z.boolean(),
      decisionReason: z.string().nullable(),
      reviewerName: z.string().nullable(),
    })
    .nullable(),
});
export const FinancialView = z.object({
  venture: z.object({
    id: z.string().uuid(),
    name: z.string(),
    status: z.string(),
  }),
  canPost: z.boolean(),
  canClaim: z.boolean(),
  members: z.array(z.object({ id: z.string(), name: z.string() })),
  balance: z.string(),
  methodBalances: z
    .object({ Cash: z.string(), GCash: z.string(), Unassigned: z.string() })
    .optional(),
  edits: z
    .array(
      z.object({
        id: z.string(),
        actorName: z.string(),
        createdAt: z.string(),
        reason: z.string(),
        before: z.string(),
        after: z.string(),
      }),
    )
    .optional(),
  inflows: z.string(),
  outflows: z.string(),
  cashCredits: z.string(),
  transactions: z.array(Tx),
  credits: z.array(
    z.object({
      id: z.string(),
      transactionId: z.string(),
      memberName: z.string(),
      credits: z.string(),
      createdAt: z.string(),
    }),
  ),
});
export const FinancialId = z.object({ id: z.string().uuid() });
export const EvidenceLink = z.object({ url: z.string().url() });
export type FinancialInputType = z.infer<typeof FinancialInput>;
