import { VentureModal } from './VentureModal';
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  EquityProposalRequest,
  EquityView,
  type EquityProposalRecord,
  type EquityPoolType,
} from '../../../shared/contracts/venture-equity';
import { VentureWriteResponseSchema } from '../../../shared/contracts/venture';
import { apiFetch } from '../../lib/api';

const percent = (value: number) => (value / 100).toFixed(2) + '%';
const participantKey = (row: { id: string; kind: string }) =>
  row.kind + ':' + row.id;
const pools = ['fixed', 'dynamic'] as const;
const poolLabel = { fixed: 'Fixed', dynamic: 'Dynamic' };
const allocationKey = (
  row: Parameters<typeof participantKey>[0] & { pool: EquityPoolType },
) => participantKey(row) + ':' + row.pool;

export function VentureEquityPanel({
  id,
  memberId,
  accessToken,
  admin,
  active,
  editing,
}: {
  id: string;
  memberId?: string;
  accessToken?: string;
  admin: boolean;
  active: boolean;
  editing: boolean;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const path = `/ventures/${id}/equity`;
  const key = ['venture-equity', id, memberId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => apiFetch(path, EquityView, { accessToken }),
    refetchInterval: 15_000,
  });
  const mutation = useMutation({
    mutationFn: ({
      method,
      body,
    }: {
      method: 'POST' | 'PATCH';
      body: unknown;
    }) =>
      apiFetch(path, VentureWriteResponseSchema, { method, body, accessToken }),
    onSuccess: async (_result, { method }) => {
      await client.invalidateQueries();
      if (method === 'POST') await navigate('?tab=equity', { replace: true });
    },
  });
  if (query.isPending) return <p role="status">Loading allocation…</p>;
  if (query.isError)
    return (
      <p role="alert">
        Could not load allocation.{' '}
        <button onClick={() => void query.refetch()}>Retry</button>
      </p>
    );
  const { currentId, proposals, participants } = query.data;
  const current = proposals.find((proposal) => proposal.id === currentId);
  const pending = proposals.find((proposal) => proposal.status === 'pending');
  const voted = pending?.votes.some((vote) => vote.voterId === memberId);
  const canVote =
    active && !voted && pending?.voters.some((voter) => voter.id === memberId);
  const canPropose = admin && active && !pending;
  const closed = proposals.filter((proposal) => proposal.status !== 'pending');
  return (
    <div className="venture-overview">
      <section className="registry-panel">
        {editing && canPropose && (
          <VentureModal
            wide
            restoreFocusTo='a[href$="?tab=equity&mode=edit"]'
            title={
              current
                ? 'Propose an allocation change'
                : 'Set initial percentages'
            }
            close={() => void navigate('?tab=equity', { replace: true })}
          >
            <AllocationForm
              key={currentId ?? 'initial'}
              participants={participants}
              current={current}
              saving={mutation.isPending}
              submit={(body) => mutation.mutate({ method: 'POST', body })}
            />
            {mutation.error && <p role="alert">{mutation.error.message}</p>}
          </VentureModal>
        )}
        <header className="venture-section-heading">
          <h2>Current allocation</h2>
          {canPropose && (
            <Link
              className="registry-primary-button venture-action"
              to="?tab=equity&mode=edit"
            >
              {current ? 'Propose a change' : 'Set initial percentages'}
            </Link>
          )}
        </header>
        {current ? (
          <AllocationTable proposal={current} />
        ) : (
          <p>No approved allocation yet.</p>
        )}
        {mutation.error && <p role="alert">{mutation.error.message}</p>}
      </section>
      <section className="registry-panel">
        <h2>Approval</h2>
        <p>
          Every named founder must approve the same proposal before the
          allocation takes effect.
        </p>
        {pending ? (
          <>
            <h3>Proposed allocation</h3>
            <p>{pending.reason}</p>
            <p>
              Submitted by {pending.author.name}. Voting closes{' '}
              {new Date(pending.expiresAt).toLocaleString('en-PH')}.
            </p>
            <AllocationTable proposal={pending} previous={current} />
            <ul className="venture-member-list">
              {pending.voters.map((voter) => (
                <li key={voter.id}>
                  <strong>{voter.name}</strong> ·{' '}
                  {pending.votes.some((vote) => vote.voterId === voter.id)
                    ? 'Approved'
                    : 'Awaiting vote'}
                </li>
              ))}
            </ul>
            <div className="venture-equity-actions">
              {canVote &&
                (['approve', 'reject'] as const).map((decision) => (
                  <button
                    key={decision}
                    className={
                      decision === 'approve'
                        ? 'registry-primary-button'
                        : 'registry-secondary-button'
                    }
                    disabled={mutation.isPending}
                    onClick={() =>
                      mutation.mutate({
                        method: 'PATCH',
                        body: { proposalId: pending.id, decision },
                      })
                    }
                  >
                    {decision === 'approve'
                      ? 'Approve proposal'
                      : 'Reject proposal'}
                  </button>
                ))}
              {admin && active && (
                <button
                  className="registry-secondary-button"
                  disabled={mutation.isPending}
                  onClick={() =>
                    mutation.mutate({
                      method: 'PATCH',
                      body: { proposalId: pending.id, decision: 'withdraw' },
                    })
                  }
                >
                  Withdraw proposal
                </button>
              )}
            </div>
          </>
        ) : (
          <p>No proposal awaiting a vote.</p>
        )}
        {closed.length > 0 && (
          <section className="venture-equity-history">
            <h3>Allocation history</h3>
            {closed.map((proposal) => (
              <details key={proposal.id}>
                <summary>
                  {proposal.status} ·{' '}
                  {new Date(
                    proposal.closedAt ?? proposal.createdAt,
                  ).toLocaleDateString('en-PH', {
                    dateStyle: 'medium',
                    timeZone: 'Asia/Manila',
                  })}
                </summary>
                <p>{proposal.reason}</p>
                <AllocationTable
                  proposal={proposal}
                  previous={proposals.find(
                    (entry) => entry.id === proposal.baseId,
                  )}
                />
                <ul>
                  {proposal.voters.map((voter) => {
                    const vote = proposal.votes.find(
                      (entry) => entry.voterId === voter.id,
                    );
                    return (
                      <li key={voter.id}>
                        {voter.name} ·{' '}
                        {vote
                          ? `${vote.decision === 'approve' ? 'Approved' : 'Rejected'} on ${new Date(vote.at).toLocaleString('en-PH')}`
                          : 'No vote'}
                      </li>
                    );
                  })}
                </ul>
              </details>
            ))}
          </section>
        )}
      </section>
    </div>
  );
}

function AllocationBar({
  rows,
  inputPrefix,
}: {
  rows: EquityProposalRecord['allocations'];
  inputPrefix?: string;
}) {
  const valid = rows.filter(
    (row) => Number.isFinite(row.basisPoints) && row.basisPoints > 0,
  );
  const byParticipant = new Map<string, typeof valid>();
  for (const row of valid) {
    const key = participantKey(row);
    const shares = byParticipant.get(key);
    if (shares) shares.push(row);
    else byParticipant.set(key, [row]);
  }
  const total = valid.reduce((sum, row) => sum + row.basisPoints, 0);
  const remaining = Math.max(0, 10000 - total);

  return (
    <div
      className="venture-allocation-chart"
      role="group"
      aria-label="100% allocation bar"
    >
      <div className="venture-allocation-track">
        {[...byParticipant].map(([key, shares]) => {
          const name = shares[0].name;
          const shareTotal = shares.reduce(
            (sum, row) => sum + row.basisPoints,
            0,
          );
          const fixed =
            shares.find((row) => row.pool === 'fixed')?.basisPoints ?? 0;
          const fixedWidth = (fixed / shareTotal) * 100;
          const style = {
            flexBasis: `${shareTotal / 100}%`,
            background: `linear-gradient(to right, var(--venture-allocated-fixed) ${fixedWidth}%, var(--venture-allocated-dynamic) ${fixedWidth}%)`,
          };
          const label = `${name} · ${percent(shareTotal)}`;
          return inputPrefix ? (
            <button
              type="button"
              key={key}
              className="venture-allocation-segment venture-allocation-owner"
              style={style}
              title={label}
              aria-label={`Edit ${label}`}
              onClick={() =>
                document
                  .getElementById(inputPrefix + allocationKey(shares[0]))
                  ?.focus()
              }
            >
              {shareTotal >= 800 && (
                <span>
                  {name} {percent(shareTotal)}
                </span>
              )}
            </button>
          ) : (
            <span
              key={key}
              className="venture-allocation-segment venture-allocation-owner"
              style={style}
              title={label}
              aria-hidden="true"
            >
              {shareTotal >= 2000 && <span>{percent(shareTotal)}</span>}
            </span>
          );
        })}
        {remaining > 0 && (
          <span
            className="venture-allocation-segment remaining"
            style={{ flexBasis: `${(remaining / 10000) * 100}%` }}
          />
        )}
      </div>
      <div className="venture-allocation-scale" aria-hidden="true">
        <span>0%</span>
        <span>100%</span>
      </div>
      <ul className="venture-allocation-legend">
        {inputPrefix
          ? [...byParticipant].map(([key, shares]) => (
              <li key={key} className="venture-allocation-person">
                <strong>
                  {shares[0].name} ·{' '}
                  {percent(
                    shares.reduce((sum, row) => sum + row.basisPoints, 0),
                  )}
                </strong>
                {shares.map((row) => (
                  <span key={row.pool}>
                    <span
                      className={`venture-allocation-swatch pool-${row.pool}`}
                      aria-hidden="true"
                    />
                    {poolLabel[row.pool]} {percent(row.basisPoints)}
                  </span>
                ))}
              </li>
            ))
          : pools
              .filter((pool) => valid.some((row) => row.pool === pool))
              .map((pool) => (
                <li key={pool}>
                  <span
                    className={`venture-allocation-swatch pool-${pool}`}
                    aria-hidden="true"
                  />
                  {poolLabel[pool]}
                </li>
              ))}
        {remaining > 0 && (
          <li>
            <span
              className="venture-allocation-swatch remaining"
              aria-hidden="true"
            />
            Unallocated · {percent(remaining)}
          </li>
        )}
        {total > 10000 && <li>Overallocated by {percent(total - 10000)}</li>}
      </ul>
    </div>
  );
}

function AllocationTable({
  proposal,
  previous,
}: {
  proposal: EquityProposalRecord;
  previous?: EquityProposalRecord;
}) {
  const old = new Map(
    previous?.allocations.map((row) => [allocationKey(row), row]),
  );
  const proposed = new Map(
    proposal.allocations.map((row) => [allocationKey(row), row]),
  );
  return (
    <>
      <AllocationBar rows={proposal.allocations} />
      <div className="venture-table-scroll">
        <table className="venture-table">
          <thead>
            <tr>
              <th scope="col">Participant</th>
              <th scope="col">Pool</th>
              {previous && <th scope="col">Before</th>}
              <th scope="col">{previous ? 'After' : 'Allocation'}</th>
            </tr>
          </thead>
          <tbody>
            {[...new Map([...old, ...proposed])].map(([key, row]) => (
              <tr key={key}>
                <th scope="row">{row.name}</th>
                <td>{poolLabel[row.pool]}</td>
                {previous && <td>{percent(old.get(key)?.basisPoints ?? 0)}</td>}
                <td>{percent(proposed.get(key)?.basisPoints ?? 0)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {pools.map((pool) => (
              <tr key={pool}>
                <th scope="row" colSpan={2}>
                  {poolLabel[pool]} subtotal
                </th>
                {previous && (
                  <td>
                    {percent(
                      previous.allocations
                        .filter((row) => row.pool === pool)
                        .reduce((sum, row) => sum + row.basisPoints, 0),
                    )}
                  </td>
                )}
                <td>
                  {percent(
                    proposal.allocations
                      .filter((row) => row.pool === pool)
                      .reduce((sum, row) => sum + row.basisPoints, 0),
                  )}
                </td>
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
    </>
  );
}

function AllocationForm({
  participants,
  current,
  saving,
  submit,
}: {
  participants: ReturnType<typeof EquityView.parse>['participants'];
  current?: EquityProposalRecord;
  saving: boolean;
  submit: (body: ReturnType<typeof EquityProposalRequest.parse>) => void;
}) {
  const inputPrefix = useId();
  const initial = Object.fromEntries(
    current?.allocations.map((row) => [
      allocationKey(row),
      (row.basisPoints / 100).toFixed(2),
    ]) ?? [],
  );
  const [values, setValues] = useState(initial);
  const [error, setError] = useState('');
  const eligible = [
    ...new Map(
      [...(current?.allocations ?? []), ...participants].map((row) => [
        participantKey(row),
        row,
      ]),
    ).values(),
  ];
  const readBasisPoints = (value: string) => {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return NaN;
    const [whole, fraction = ''] = value.split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  };
  const allocations = eligible.flatMap(({ id, kind }) =>
    pools.flatMap((pool) => {
      const value = values[allocationKey({ id, kind, pool })];
      const basisPoints = value ? readBasisPoints(value) : 0;
      return basisPoints === 0 ? [] : [{ id, kind, pool, basisPoints }];
    }),
  );
  const subtotal = (pool: EquityPoolType) =>
    allocations
      .filter((row) => row.pool === pool)
      .reduce((sum, row) => sum + row.basisPoints, 0);
  const total = allocations.reduce((sum, row) => sum + row.basisPoints, 0);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = EquityProposalRequest.safeParse({
      baseId: current?.id ?? null,
      reason: new FormData(event.currentTarget).get('reason'),
      allocations,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the percentages.');
      return;
    }
    setError('');
    submit(parsed.data);
  }
  return (
    <form className="venture-form venture-section-form" onSubmit={onSubmit}>
      <h2>{current ? 'Propose new percentages' : 'Initial percentages'}</h2>
      <p>
        Assign each participant a fixed share, a dynamic starting share, or
        both. Enter each as a percentage of the full allocation. Both pools
        together must total 100.00%.
      </p>
      {!eligible.length && (
        <p>Add venture members before proposing an allocation.</p>
      )}
      <AllocationBar
        rows={allocations.map((row) => ({
          ...row,
          name:
            eligible.find(
              (entry) => participantKey(entry) === participantKey(row),
            )?.name ?? '',
        }))}
        inputPrefix={inputPrefix}
      />
      {eligible.map((row) => (
        <fieldset key={participantKey(row)} className="venture-pool-fields">
          <legend>{row.name}</legend>
          {pools.map((pool) => {
            const key = allocationKey({ ...row, pool });
            return (
              <label key={key}>
                {poolLabel[pool]} (%)
                <input
                  id={inputPrefix + key}
                  aria-label={`${row.name} ${poolLabel[pool].toLowerCase()} (%)`}
                  autoComplete="off"
                  inputMode="decimal"
                  maxLength={6}
                  value={values[key] ?? ''}
                  onChange={(event) =>
                    setValues({ ...values, [key]: event.target.value })
                  }
                />
              </label>
            );
          })}
        </fieldset>
      ))}
      <p aria-live="polite">
        {Number.isFinite(total)
          ? `Fixed: ${percent(subtotal('fixed'))} · Dynamic: ${percent(subtotal('dynamic'))} · Total: ${percent(total)}`
          : 'Check percentages'}
      </p>
      <label>
        Reason for proposal
        <textarea name="reason" required maxLength={1000} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="registry-dialog-actions">
        <Link
          className="registry-secondary-button venture-action"
          to="?tab=equity"
        >
          Cancel
        </Link>
        <button
          className="registry-primary-button"
          disabled={saving || total !== 10000}
        >
          Submit for approval
        </button>
      </div>
    </form>
  );
}
