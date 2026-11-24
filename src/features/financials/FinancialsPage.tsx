import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FinancialOptions,
  FinancialView,
  FinancialInput,
  FinancialId,
  EvidenceLink,
  FinancialDecision,
  EditableWalletKinds,
  WalletEntryEdit,
  WalletBalanceAdjustment,
  PaymentMethod,
} from '../../../shared/contracts/financial';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../auth/auth-context';
import { ProjectDialog } from '../projects/ProjectDialog';
import '../projects/projects.css';
import '../ventures/ventures.css';
import './financials.css';

type View = z.infer<typeof FinancialView>;
type Tx = View['transactions'][number];
const kinds = [
  ['DEPOSIT', 'Deposit'],
  ['WITHDRAWAL', 'Withdrawal'],
  ['CLIENT_PAYMENT', 'Client payment'],
  ['FOUNDER_FUNDING', 'Founder funding'],
  ['LOAN', 'Founder loan'],
  ['LOAN_REPAYMENT', 'Loan repayment'],
  ['COMPANY_EXPENSE', 'Company expense'],
  ['PERSONAL_EXPENSE', 'Cash contribution'],
  ['REIMBURSEMENT', 'Full reimbursement'],
  ['TRANSFER', 'Transfer'],
];
const money = (v: string) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(
    Number(v),
  );
const date = (v: string) =>
  new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Manila',
  }).format(new Date(v));
const label = (kind: string) =>
  kinds.find((k) => k[0] === kind)?.[1] ??
  kind.toLowerCase().replaceAll('_', ' ');
function FinanceIcon({
  name,
  size = 16,
}: {
  name:
    | 'Cash'
    | 'GCash'
    | 'Total'
    | 'edit'
    | 'receipt'
    | 'review'
    | 'reverse'
    | 'in'
    | 'out';
  size?: number;
}) {
  const paths = {
    Cash: (
      <>
        <rect x="2" y="5" width="20" height="14" rx="2" />
        <circle cx="12" cy="12" r="2" />
        <path d="M6 12h.01M18 12h.01" />
      </>
    ),
    GCash: (
      <>
        <rect x="6" y="2" width="12" height="20" rx="2" />
        <path d="M12 18h.01" />
      </>
    ),
    Total: (
      <>
        <path d="M20 8V6a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15v12H5a2 2 0 0 1-2-2V6" />
        <path d="M20 12h-5v4h5" />
      </>
    ),
    edit: (
      <path d="m14 6 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z" />
    ),
    receipt: (
      <>
        <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" />
        <path d="M9 8h6m-6 4h6" />
      </>
    ),
    review: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    reverse: <path d="M8 4 3 9l5 5M3 9h11a5 5 0 0 1 0 10h-3" />,
    in: <path d="M6 18 18 6M8 6h10v10" />,
    out: <path d="m6 6 12 12M8 18h10V8" />,
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

function EntryAction({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: 'edit' | 'receipt' | 'review' | 'reverse';
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-action={icon}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <FinanceIcon name={icon} />
    </button>
  );
}

function FinanceModal({
  title,
  close,
  pending,
  children,
}: {
  title: string;
  close: () => void;
  pending: boolean;
  children: ReactNode;
}) {
  return (
    <ProjectDialog
      creation
      title={title}
      pending={pending}
      onClose={close}
      className="vw-add-project-dialog venture-project-dialog financial-dialog"
    >
      {children}
    </ProjectDialog>
  );
}
export function FinancialsPage() {
  const { session } = useAuth();
  const accessToken = session?.access_token;
  const client = useQueryClient();
  const [search, setSearch] = useSearchParams();
  const [modal, setModal] = useState<{
    kind: 'record' | 'review' | 'reverse' | 'edit' | 'adjust';
    method?: z.infer<typeof PaymentMethod>;
    tx?: Tx;
  } | null>(null);
  const [methodFilter, setMethodFilter] = useState('All');
  const [notice, setNotice] = useState('');
  const accounts = useQuery({
    queryKey: ['financial-accounts', accessToken],
    queryFn: () => apiFetch('/financials', FinancialOptions, { accessToken }),
  });
  const ventureId = search.get('venture') ?? accounts.data?.ventures[0]?.id;
  const path = `/financials/${ventureId}`;
  const account = useQuery({
    queryKey: ['financials', ventureId, accessToken],
    enabled: Boolean(ventureId),
    queryFn: () => apiFetch(path, FinancialView, { accessToken }),
    refetchInterval: 30000,
  });
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['financials'] });
    setModal(null);
    setNotice('Financial record saved.');
  };
  const action = useMutation({
    mutationFn: ({ url, body }: { url: string; body: unknown }) =>
      apiFetch(url, FinancialId, { method: 'POST', accessToken, body }),
    onSuccess: refresh,
  });
  const receipt = useMutation({
    mutationFn: async (id: string) =>
      apiFetch(`${path}/evidence/${id}`, EvidenceLink, { accessToken }),
    onSuccess: ({ url }) => {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    },
  });
  function open(
    kind: 'record' | 'review' | 'reverse' | 'edit' | 'adjust',
    tx?: Tx,
    method?: z.infer<typeof PaymentMethod>,
  ) {
    action.reset();
    setNotice('');
    setModal({ kind, tx, method });
  }
  const data = account.data;
  const visibleTransactions = (data?.transactions ?? []).filter(
    (t) =>
      methodFilter === 'All' ||
      (t.paymentMethod ?? 'Unassigned') === methodFilter,
  );
  return (
    <main className="financial-page">
      <header className="financial-header">
        <div>
          <h1>Financials</h1>
          <p>Payment balances and manual entries for the selected venture.</p>
        </div>
        <div className="financial-header-controls">
          {accounts.data && accounts.data.ventures.length > 0 && (
            <label className="financial-selector">
              Venture
              <select
                aria-label="Venture"
                value={ventureId}
                onChange={(e) => {
                  setSearch({ venture: e.target.value });
                  setNotice('');
                }}
              >
                {accounts.data.ventures.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.status !== 'ACTIVE' ? ' · Archived' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {data?.venture.status === 'ACTIVE' &&
            (data.canPost || data.canClaim) && (
              <button
                className="financial-primary-button"
                onClick={() => open('record')}
              >
                + Add entry
              </button>
            )}
        </div>
      </header>
      {accounts.isPending && <p role="status">Loading financial accounts…</p>}
      {(accounts.isError || account.isError) && (
        <p role="alert">
          {accounts.error?.message ?? account.error?.message}
          <button
            onClick={() => {
              void accounts.refetch();
              void account.refetch();
            }}
          >
            Retry
          </button>
        </p>
      )}
      {accounts.data?.ventures.length === 0 && (
        <section className="financial-panel">
          <h2>No financial accounts available</h2>
          <p>
            Financials is available to admins and active founders of each
            venture.
          </p>
        </section>
      )}
      {account.isPending && ventureId && (
        <p role="status">Loading venture financials…</p>
      )}
      {data && (
        <>
          {data.venture.status !== 'ACTIVE' && (
            <p role="status">Archived account · read-only</p>
          )}

          {notice && <p role="status">{notice}</p>}
          {receipt.isError && <p role="alert">{receipt.error.message}</p>}
          {
            <div className="financial-summary" aria-label="Wallet balances">
              {PaymentMethod.options.map((method) => (
                <section
                  className="financial-balance"
                  data-method={method}
                  key={method}
                >
                  <span className="financial-balance-icon">
                    <FinanceIcon name={method} size={20} />
                  </span>
                  <div className="financial-balance-content">
                    <span>{method}</span>
                    <div className="financial-balance-value">
                      <strong>
                        {money(data.methodBalances?.[method] ?? '0')}
                      </strong>
                      {data.canPost && (
                        <EntryAction
                          icon="edit"
                          label={`Adjust ${method} balance`}
                          onClick={() => open('adjust', undefined, method)}
                        />
                      )}
                    </div>
                  </div>
                </section>
              ))}
              <section className="financial-balance">
                <span className="financial-balance-icon">
                  <FinanceIcon name="Total" size={20} />
                </span>
                <div className="financial-balance-content">
                  <span>Total</span>
                  <strong>{money(data.balance)}</strong>
                  {Number(data.methodBalances?.Unassigned ?? 0) !== 0 && (
                    <small>
                      Includes {money(data.methodBalances!.Unassigned)}{' '}
                      unassigned
                    </small>
                  )}
                </div>
              </section>
            </div>
          }
          <section className="financial-ledger">
            <div className="financial-ledger-header">
              <h2>Entries</h2>
              <select
                className="financial-filter"
                aria-label="Filter by payment method"
                value={methodFilter}
                onChange={(event) => setMethodFilter(event.target.value)}
              >
                {['All', ...PaymentMethod.options, 'Unassigned'].map(
                  (method) => (
                    <option key={method}>{method}</option>
                  ),
                )}
              </select>
            </div>
            {visibleTransactions.length === 0 ? (
              <p className="financial-empty">
                {methodFilter === 'All'
                  ? 'No records yet.'
                  : 'No entries for this payment method.'}
              </p>
            ) : (
              <div
                className="financial-table-wrap"
                role="region"
                aria-label="Wallet entries"
                tabIndex={0}
              >
                <table className="financial-table financial-entries">
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Type</th>
                      <th scope="col">Category</th>
                      <th scope="col">Description</th>
                      <th scope="col">Method</th>
                      <th scope="col" className="financial-amount">
                        Amount
                      </th>

                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTransactions.map((t) => (
                      <tr key={t.id}>
                        <td className="financial-date">
                          <time dateTime={t.occurredAt}>
                            {new Intl.DateTimeFormat('en-CA', {
                              timeZone: 'Asia/Manila',
                              dateStyle: 'short',
                            }).format(new Date(t.occurredAt))}
                          </time>
                        </td>
                        <td>
                          <span
                            className="financial-tag"
                            data-flow={Math.sign(Number(t.walletDelta))}
                          >
                            {Number(t.walletDelta) !== 0 && (
                              <FinanceIcon
                                name={Number(t.walletDelta) > 0 ? 'in' : 'out'}
                                size={13}
                              />
                            )}
                            {t.kind === 'CLIENT_PAYMENT' ||
                            (t.kind === 'DEPOSIT' &&
                              t.category !== 'Balance adjustment')
                              ? 'Income'
                              : t.kind === 'COMPANY_EXPENSE'
                                ? 'Expense'
                                : label(t.kind)}
                          </span>
                        </td>
                        <td className="financial-category">
                          {t.category || '—'}
                        </td>
                        <td className="financial-description">
                          {t.description}
                          {t.claim && (
                            <small>Claim: {t.claim.status.toLowerCase()}</small>
                          )}
                          {t.reversedAt && <small>Reversed</small>}
                          <details className="financial-record-details">
                            <summary>Details</summary>
                            <div>
                              {!t.reference.startsWith('Entry ') && (
                                <p>Reference: {t.reference}</p>
                              )}
                              <p>
                                Recorded by {t.actorName}
                                {t.memberName ? ` · For ${t.memberName}` : ''}
                              </p>
                              {t.claim?.decisionReason && (
                                <p>Review notes: {t.claim.decisionReason}</p>
                              )}
                              {t.reversedAt && (
                                <p>Reversed · {date(t.reversedAt)}</p>
                              )}
                              {t.sourceId && <p>Linked record: {t.sourceId}</p>}
                              {t.transferId && <p>Transfer: {t.transferId}</p>}
                            </div>
                          </details>
                        </td>
                        <td>
                          <span
                            className="financial-tag"
                            data-method={t.paymentMethod}
                          >
                            {t.paymentMethod && (
                              <FinanceIcon name={t.paymentMethod} size={13} />
                            )}
                            {t.paymentMethod ?? 'Unassigned'}
                          </span>
                        </td>
                        <td
                          className="financial-amount"
                          data-flow={Math.sign(Number(t.walletDelta))}
                        >
                          {Number(t.walletDelta) > 0 ? '+' : ''}
                          {money(
                            Number(t.walletDelta) === 0
                              ? t.amount
                              : t.walletDelta,
                          )}
                          {Number(t.walletDelta) === 0 && (
                            <small>Personal funds</small>
                          )}
                        </td>
                        <td>
                          <div className="financial-actions">
                            {t.canEdit && (
                              <EntryAction
                                icon="edit"
                                label="Edit"
                                onClick={() => open('edit', t)}
                              />
                            )}
                            {t.evidenceId && (
                              <EntryAction
                                icon="receipt"
                                label="View receipt"
                                disabled={receipt.isPending}
                                onClick={() => receipt.mutate(t.evidenceId!)}
                              />
                            )}
                            {t.claim?.canReview && (
                              <EntryAction
                                icon="review"
                                label="Review claim"
                                onClick={() => open('review', t)}
                              />
                            )}
                            {data.canPost &&
                              !t.reversedAt &&
                              t.kind !== 'REVERSAL' && (
                                <EntryAction
                                  icon="reverse"
                                  label="Reverse"
                                  onClick={() => open('reverse', t)}
                                />
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {
            <section className="financial-panel">
              <h2>Cash credit ledger</h2>
              <p>
                Approved cash credits:{' '}
                <strong data-cash-credits>{data.cashCredits}</strong>
              </p>
              <p>
                Approved cash-at-risk credits and audited adjustments. These are
                contribution credits, not issued shares.
              </p>
              {data.credits.length === 0 ? (
                <p>No approved cash credits yet.</p>
              ) : (
                <div
                  className="financial-table-wrap"
                  role="region"
                  aria-label="Cash credit records"
                  tabIndex={0}
                >
                  <table className="financial-table">
                    <thead>
                      <tr>
                        <th>Founder</th>
                        <th>Credits</th>
                        <th>Recorded (Manila)</th>
                        <th>Financial record</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.credits.map((c) => (
                        <tr key={c.id}>
                          <td>{c.memberName}</td>
                          <td>{c.credits}</td>
                          <td>{date(c.createdAt)}</td>
                          <td>{c.transactionId}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          }
          {
            <section className="financial-panel">
              <h2>Wallet change log</h2>
              {!data.edits?.length && <p>No wallet changes yet.</p>}
              {data.edits?.map((edit) => (
                <article key={edit.id}>
                  <strong>
                    {edit.actorName} · {date(edit.createdAt)}
                  </strong>
                  <p>{edit.reason}</p>
                  <p>Before: {edit.before}</p>
                  <p>After: {edit.after}</p>
                </article>
              ))}
            </section>
          }
        </>
      )}
      {modal && data && (
        <FinanceModal
          title={
            modal.kind === 'record'
              ? 'Record financial transaction'
              : modal.kind === 'review'
                ? 'Review cash contribution'
                : modal.kind === 'edit'
                  ? 'Edit wallet entry'
                  : modal.kind === 'adjust'
                    ? `Adjust ${modal.method} balance`
                    : 'Reverse financial transaction'
          }
          pending={action.isPending}
          close={() => setModal(null)}
        >
          {action.isError && <p role="alert">{action.error.message}</p>}
          {modal.kind === 'record' ? (
            <TransactionForm
              data={data}
              ventures={accounts.data?.ventures ?? []}
              pending={action.isPending}
              submit={(body) =>
                action.mutateAsync({ url: `${path}/transactions`, body })
              }
            />
          ) : modal.kind === 'edit' || modal.kind === 'adjust' ? (
            <WalletChangeForm
              tx={modal.tx}
              method={modal.method}
              pending={action.isPending}
              balance={
                modal.method ? data.methodBalances?.[modal.method] : undefined
              }
              submit={(body) =>
                action.mutate({
                  url: modal.tx
                    ? `${path}/transactions/${modal.tx.id}/edit`
                    : `${path}/wallet-adjustments`,
                  body,
                })
              }
            />
          ) : (
            <DecisionForm
              kind={modal.kind}
              tx={modal.tx!}
              pending={action.isPending}
              submit={(body) =>
                action.mutate({
                  url:
                    modal.kind === 'review'
                      ? `${path}/claims/${modal.tx!.claim!.id}/decision`
                      : `${path}/transactions/${modal.tx!.id}/reverse`,
                  body,
                })
              }
            />
          )}
        </FinanceModal>
      )}
    </main>
  );
}
function TransactionForm({
  data,
  ventures,
  pending,
  submit,
}: {
  data: View;
  ventures: { id: string; name: string; status: string }[];
  pending: boolean;
  submit: (body: z.infer<typeof FinancialInput>) => Promise<unknown>;
}) {
  const {
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm({
    defaultValues: {
      kind: data.canClaim ? 'PERSONAL_EXPENSE' : 'CLIENT_PAYMENT',
      amount: '',
      description: '',
      paymentMethod: 'Cash',
      category: '',
      sourceId: '',
      memberId: '',
      destinationId: '',
      occurredAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16),
    },
  });
  const [requestId] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState('');
  const kind = watch('kind');
  const linked = ['REIMBURSEMENT', 'LOAN_REPAYMENT'].includes(kind);
  function chooseKind(next: string) {
    if (kind === next) return;
    if (linked || ['REIMBURSEMENT', 'LOAN_REPAYMENT'].includes(next))
      setValue('amount', '');
    setValue('sourceId', '');
    setValue('kind', next);
  }

  return (
    <form
      className="venture-form financial-form"
      onSubmit={handleSubmit(async (values) => {
        setFormError('');
        try {
          const parsed = FinancialInput.parse({
            ...values,
            kind,
            requestId,
            amount: values.amount.trim(),
            paymentMethod: values.paymentMethod || null,
            category: values.category || null,
            occurredAt: new Date(values.occurredAt).toISOString(),
            claim: kind === 'PERSONAL_EXPENSE',
            memberId: ['FOUNDER_FUNDING', 'LOAN'].includes(kind)
              ? values.memberId || null
              : null,
            sourceId: linked ? values.sourceId || null : null,
            destinationId:
              kind === 'TRANSFER' ? values.destinationId || null : null,
          });
          await submit(parsed);
        } catch (error) {
          if (error instanceof z.ZodError)
            setFormError(error.issues[0]?.message ?? 'Check the form.');
          else
            setFormError(
              error instanceof Error ? error.message : 'Unable to save.',
            );
        }
      })}
    >
      <fieldset disabled={pending || isSubmitting}>
        <div
          className="financial-entry-types"
          role="group"
          aria-label="Quick entry type"
        >
          {(
            [
              [
                'Income',
                'CLIENT_PAYMENT',
                data.canPost || data.canClaim,
                'Only admins and active founders can record wallet income.',
              ],
              [
                'Expense',
                'COMPANY_EXPENSE',
                data.canPost || data.canClaim,
                'Only admins and active founders can record company expenses.',
              ],
              [
                'Cash contribution',
                'PERSONAL_EXPENSE',
                data.canClaim,
                'Only active founders can submit personal contributions.',
              ],
            ] as const
          ).map(([label, entryKind, allowed, unavailable]) => (
            <button
              key={entryKind}
              type="button"
              aria-pressed={kind === entryKind}
              disabled={!allowed}
              title={allowed ? undefined : unavailable}
              onClick={() => chooseKind(entryKind)}
            >
              {label}
            </button>
          ))}
        </div>

        {data.canPost && (
          <details>
            <summary>
              More entry types
              {![
                'CLIENT_PAYMENT',
                'COMPANY_EXPENSE',
                'PERSONAL_EXPENSE',
              ].includes(kind) && ` · ${label(kind)}`}
            </summary>
            <div
              className="financial-entry-types"
              role="group"
              aria-label="More entry types"
            >
              {kinds
                .filter(
                  ([key]) =>
                    ![
                      'CLIENT_PAYMENT',
                      'COMPANY_EXPENSE',
                      'PERSONAL_EXPENSE',
                    ].includes(key),
                )
                .map(([key, title]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={kind === key}
                    onClick={() => chooseKind(key)}
                  >
                    {title}
                  </button>
                ))}
            </div>
          </details>
        )}
        {kind === 'PERSONAL_EXPENSE' && (
          <p>
            Record your own personal funds spent for this venture. Unspent
            deposits, loans, company-funded spending and reimbursed expenses do
            not qualify.
          </p>
        )}
        {['FOUNDER_FUNDING', 'LOAN'].includes(kind) && (
          <label>
            Founder
            <select {...register('memberId')} required>
              <option value="">Choose founder</option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {linked && (
          <label>
            {kind === 'REIMBURSEMENT'
              ? 'Personal expense to reimburse'
              : 'Loan to repay'}
            <select
              aria-label={
                kind === 'REIMBURSEMENT'
                  ? 'Personal expense to reimburse'
                  : 'Loan to repay'
              }
              {...register('sourceId', {
                onChange: (e) => {
                  const tx = data.transactions.find(
                    (t) => t.id === e.target.value,
                  );
                  if (tx) setValue('amount', tx.amount);
                },
              })}
              required
            >
              <option value="">Choose recorded item</option>
              {data.transactions
                .filter(
                  (t) =>
                    !t.reversedAt &&
                    t.kind ===
                      (kind === 'REIMBURSEMENT'
                        ? 'PERSONAL_EXPENSE'
                        : 'LOAN') &&
                    !data.transactions.some(
                      (s) =>
                        s.sourceId === t.id && !s.reversedAt && s.kind === kind,
                    ),
                )
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.memberName ?? t.actorName} · {t.description} ·{' '}
                    {money(t.amount)}
                  </option>
                ))}
            </select>
          </label>
        )}
        {kind === 'TRANSFER' && (
          <label>
            Destination venture
            <select {...register('destinationId')} required>
              <option value="">Choose venture</option>
              {ventures
                .filter(
                  (v) => v.id !== data.venture.id && v.status === 'ACTIVE',
                )
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          Amount (PHP)
          <input
            {...register('amount')}
            inputMode="decimal"
            required
            readOnly={linked}
            placeholder="10000.00"
          />
        </label>
        <label>
          Category
          <input
            {...register('category')}
            maxLength={80}
            placeholder="e.g. Equipment, Transport"
          />
        </label>
        <label>
          Payment method
          <select required {...register('paymentMethod')}>
            {PaymentMethod.options.map((method) => (
              <option key={method}>{method}</option>
            ))}
          </select>
        </label>
        <label>
          Transaction date and time
          <input {...register('occurredAt')} type="datetime-local" required />
        </label>
        <label>
          Description
          <textarea
            {...register('description')}
            required
            minLength={5}
            maxLength={2000}
          />
        </label>
        {kind === 'PERSONAL_EXPENSE' && (
          <p>This contribution will be submitted for independent review.</p>
        )}
        {formError && <p role="alert">{formError}</p>}
        {linked && (
          <p>
            Full settlement only. Reimbursement cancels approved cash credits;
            loans and repayments never earn credits.
          </p>
        )}
        <button
          className="financial-primary-button"
          disabled={pending || isSubmitting}
          type="submit"
        >
          {pending || isSubmitting ? 'Saving…' : 'Save transaction'}
        </button>
      </fieldset>
    </form>
  );
}
function DecisionForm({
  kind,
  tx,
  pending,
  submit,
}: {
  kind: 'review' | 'reverse';
  tx: Tx;
  pending: boolean;
  submit: (body: unknown) => void;
}) {
  const { register, handleSubmit } = useForm({
    defaultValues: { decision: 'APPROVE', reason: '' },
  });
  const [error, setError] = useState('');
  const [requestId] = useState(() => crypto.randomUUID());
  return (
    <form
      className="venture-form financial-form"
      onSubmit={handleSubmit((values) => {
        setError('');
        if (kind === 'review') {
          const r = FinancialDecision.safeParse(values);
          if (!r.success) {
            setError(r.error.issues[0]?.message ?? 'Check your decision.');
            return;
          }
          submit(r.data);
        } else submit({ reason: values.reason, requestId });
      })}
    >
      <p>
        {tx.description} · {money(tx.amount)} · {tx.memberName ?? tx.actorName}
      </p>
      {kind === 'review' ? (
        <>
          <p>
            Approve only verified, unreimbursed personal spending at risk.
            Approval awards {(Number(tx.amount) * 4).toLocaleString('en-PH')}{' '}
            credits once.
          </p>
          <label>
            Decision
            <select {...register('decision')}>
              <option value="APPROVE">Approve qualifying expense</option>
              <option value="REJECT">Reject claim</option>
            </select>
          </label>
        </>
      ) : (
        <p>
          This creates a compensating ledger entry and credit adjustment. Both
          sides of a transfer reverse together. For corrections, reverse first
          and record the corrected transaction.
        </p>
      )}
      <label>
        {kind === 'review' ? 'Review notes' : 'Reason for reversal'}
        <textarea
          {...register('reason')}
          required
          minLength={5}
          maxLength={2000}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button
        className="financial-primary-button"
        type="submit"
        disabled={pending}
      >
        {pending
          ? 'Saving…'
          : kind === 'review'
            ? 'Save decision'
            : 'Confirm reversal'}
      </button>
    </form>
  );
}

function WalletChangeForm({
  tx,
  method,
  balance,
  pending,
  submit,
}: {
  tx?: Tx;
  method?: z.infer<typeof PaymentMethod>;
  balance?: string;
  pending: boolean;
  submit: (body: unknown) => void;
}) {
  const { register, handleSubmit } = useForm({
    defaultValues: {
      kind: tx?.kind,
      amount: tx?.amount ?? balance ?? '0.00',
      description: tx?.description ?? '',
      category: tx?.category ?? '',
      paymentMethod: tx?.paymentMethod ?? '',
      occurredAt: tx
        ? new Date(
            new Date(tx.occurredAt).getTime() -
              new Date(tx.occurredAt).getTimezoneOffset() * 60000,
          )
            .toISOString()
            .slice(0, 16)
        : '',
      reason: '',
    },
  });
  const [requestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  return (
    <form
      className="venture-form financial-form"
      onSubmit={handleSubmit((values) => {
        const parsed = tx
          ? WalletEntryEdit.safeParse({
              revision: tx.revision ?? 0,
              kind: values.kind,
              amount: values.amount,
              description: values.description,
              category: values.category || null,
              paymentMethod: values.paymentMethod || null,
              occurredAt: new Date(values.occurredAt).toISOString(),
              reason: values.reason,
            })
          : WalletBalanceAdjustment.safeParse({
              requestId,
              paymentMethod: method,
              target: values.amount,
              reason: values.reason,
            });
        if (!parsed.success) {
          setError(
            parsed.error.issues[0]?.message ?? 'Check the wallet entry.',
          );
          return;
        }
        setError('');
        submit(parsed.data);
      })}
    >
      {tx ? (
        <label>
          Transaction type
          <select {...register('kind')}>
            {EditableWalletKinds.map((kind) => (
              <option key={kind} value={kind}>
                {label(kind)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>
          Current balance: {money(balance ?? '0')}. The difference will be
          recorded as a ledger entry.
        </p>
      )}
      <label>
        {tx ? 'Amount (PHP)' : 'Correct balance (PHP)'}
        <input {...register('amount')} required inputMode="decimal" />
      </label>
      {tx && (
        <>
          <label>
            Description
            <textarea
              {...register('description')}
              required
              minLength={5}
              maxLength={2000}
            />
          </label>
          <label>
            Category
            <input {...register('category')} maxLength={80} />
          </label>
          <label>
            Payment method
            <select required {...register('paymentMethod')}>
              <option value="" disabled>
                Choose payment method
              </option>
              {PaymentMethod.options.map((method) => (
                <option key={method}>{method}</option>
              ))}
            </select>
          </label>
          <label>
            Transaction date and time
            <input type="datetime-local" {...register('occurredAt')} required />
          </label>
        </>
      )}
      <label>
        Reason for change
        <textarea
          {...register('reason')}
          required
          minLength={5}
          maxLength={2000}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="financial-primary-button" disabled={pending}>
        Save {tx ? 'changes' : 'adjustment'}
      </button>
    </form>
  );
}
