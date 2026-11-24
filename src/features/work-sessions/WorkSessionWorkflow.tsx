import { VentureTimeInChoice } from './VentureTimeInChoice';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  IdResponse,
  ReviewInbox,
  ReviewRecord,
  StartOptions,
} from '../../../shared/contracts/work-contribution';
import { apiFetch } from '../../lib/api';
import { formatDuration, formatManilaDateTime } from './work-session-format';

function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="attendance-summary-modal work-review-modal"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" onClick={close} aria-label="Close work reviews">
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function WorkSessionWorkflow({
  accessToken,
  memberId,
  startRequested,
  onStart,
  onCancel,
  starting,
  startError,
}: {
  accessToken?: string;
  memberId: string;
  startRequested: boolean;
  starting: boolean;
  startError?: string;
  onStart: (
    ventureId: string,
    projectId: string | null,
    ghrrRateId: string | null,
  ) => void;
  onCancel: () => void;
}) {
  const client = useQueryClient();
  const location = useLocation();
  const inbox = useQuery({
    queryKey: ['work-reviews', memberId],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch('/work-sessions/reviews', ReviewInbox, { accessToken }),
    refetchInterval: 30_000,
  });
  const options = useQuery({
    queryKey: ['work-start-options', memberId],
    enabled: Boolean(accessToken),
    queryFn: () =>
      apiFetch('/work-sessions/start-options', StartOptions, { accessToken }),
  });
  const refetchReviews = inbox.refetch;
  const refetchOptions = options.refetch;
  const [stage, setStage] = useState<'reviews' | 'venture' | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');
  const prompted = useRef(false);
  const acknowledged = useRef(new Set<string>());
  const requestHandled = useRef(false);
  useEffect(() => {
    if (inbox.data && !prompted.current) {
      prompted.current = true;
      if (inbox.data.assigned.length) setStage('reviews');
    }
  }, [inbox.data]);
  useEffect(() => {
    if (location.search.includes('reviews=1')) setStage('reviews');
  }, [location.key, location.search]);
  useEffect(() => {
    if (!startRequested) {
      requestHandled.current = false;
      setStage((value) => (value === 'venture' ? null : value));
      return;
    }
    if (requestHandled.current) return;
    requestHandled.current = true;
    setChecking(true);
    setCheckError('');
    void Promise.all([refetchReviews(), refetchOptions()])
      .then(([reviews, ventures]) => {
        if (reviews.error || ventures.error) {
          setCheckError('Could not check reviews and ventures. Retry Time In.');
          setStage('reviews');
          return;
        }
        setStage(
          reviews.data?.assigned.some(
            (record) => !acknowledged.current.has(record.id),
          )
            ? 'reviews'
            : 'venture',
        );
      })
      .finally(() => setChecking(false));
  }, [startRequested, refetchReviews, refetchOptions]);
  function acknowledgeReviews() {
    for (const record of inbox.data?.assigned ?? [])
      acknowledged.current.add(record.id);
  }
  function close() {
    if (stage === 'reviews') acknowledgeReviews();
    setStage(null);
    onCancel();
  }
  return (
    <>
      <button
        className="work-review-launcher"
        type="button"
        onClick={() => {
          void inbox.refetch();
          setStage('reviews');
        }}
      >
        Work reviews
        {inbox.data?.assigned.length ? ` (${inbox.data.assigned.length})` : ''}
      </button>
      {(checking || stage) && (
        <Modal
          title={
            stage === 'venture'
              ? 'Where are you working today?'
              : 'Work session reviews'
          }
          close={close}
        >
          {checking ? (
            <p role="status">Checking pending reviews…</p>
          ) : stage === 'venture' ? (
            <VentureTimeInChoice
              ventures={options.data?.ventures ?? []}
              rates={options.data?.rates ?? []}
              starting={starting}
              error={startError}
              onStart={onStart}
            />
          ) : (
            <>
              {checkError && <p role="alert">{checkError}</p>}
              {inbox.isPending && <p role="status">Loading reviews…</p>}
              {inbox.isError && (
                <p role="alert">
                  {inbox.error.message}{' '}
                  <button onClick={() => void inbox.refetch()}>Retry</button>
                </p>
              )}
              <h3>Coworker verification</h3>
              {!inbox.data?.assigned.length && inbox.isSuccess && (
                <p>No coworker shifts awaiting your review.</p>
              )}
              {inbox.data?.assigned.map((record) => (
                <WorkReview
                  key={record.id}
                  record={record}
                  accessToken={accessToken}
                  own={false}
                  refresh={() => client.invalidateQueries()}
                  options={options.data}
                />
              ))}
              {startRequested && !checkError && (
                <button
                  className="registry-primary-button"
                  onClick={() => {
                    acknowledgeReviews();
                    setStage('venture');
                  }}
                >
                  Continue to venture selection / defer remaining reviews
                </button>
              )}
              <h3>My verification history</h3>
              {inbox.data?.own
                .slice()
                .reverse()
                .map((record) => (
                  <WorkReview
                    key={record.id}
                    record={record}
                    accessToken={accessToken}
                    own
                    refresh={() => client.invalidateQueries()}
                    options={options.data}
                  />
                ))}
              {!inbox.data?.own.length && (
                <p>No founder shifts submitted for verification yet.</p>
              )}
            </>
          )}
        </Modal>
      )}
    </>
  );
}

function WorkReview({
  record,
  accessToken,
  own,
  refresh,
  options,
}: {
  record: z.infer<typeof ReviewRecord>;
  accessToken?: string;
  own: boolean;
  refresh: () => Promise<void>;
  options?: z.infer<typeof StartOptions>;
}) {
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const mutation = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      apiFetch(path, IdResponse, { method: 'POST', body, accessToken }),
    onSuccess: async () => {
      setEditing(false);
      await refresh();
    },
  });
  return (
    <details className="work-review-item">
      <summary>
        {record.contributorName} · {record.ventureName} ·{' '}
        {formatManilaDateTime(record.timeIn)} · {formatDuration(record.seconds)}{' '}
        · {record.status}
      </summary>
      <p>
        Time In {formatManilaDateTime(record.timeIn)} · Time Out{' '}
        {formatManilaDateTime(record.timeOut)}
      </p>
      {record.projectName && <p>Project: {record.projectName}</p>}
      <p className="venture-policy-copy">{record.summary}</p>
      <p>
        GHRR {record.rate ?? 'not configured'} ·{' '}
        {record.credits
          ? `Approved credits ${record.credits}`
          : record.status === 'REJECTED'
            ? 'No credits awarded'
            : record.status === 'SUPERSEDED'
              ? 'Superseded; any previous credits reversed'
              : record.rate
                ? `Pending estimate: ${((record.seconds / 3600) * Number(record.rate)).toLocaleString('en-PH', { maximumFractionDigits: 8 })} credits`
                : 'GHRR configuration is required before credit approval'}
      </p>
      {!record.review.reviewers.length && (
        <p role="status">
          No independent founder reviewers were available. An admin must
          configure founder membership before this claim can be revised.
        </p>
      )}
      <ul>
        {record.review.reviewers.map((reviewer) => {
          const decision = record.review.decisions.find(
            (entry) => entry.memberId === reviewer.id,
          );
          return (
            <li key={reviewer.id}>
              {reviewer.name} ·{' '}
              {decision
                ? `${decision.decision}: ${decision.reason}`
                : 'Pending'}
            </li>
          );
        })}
      </ul>
      {!own && (
        <>
          <label>
            Review reason
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={2000}
            />
          </label>
          <div className="venture-equity-actions">
            {(['APPROVED', 'REJECTED', 'CLARIFICATION'] as const).map(
              (decision) => (
                <button
                  key={decision}
                  disabled={
                    mutation.isPending ||
                    (decision !== 'APPROVED' && reason.trim().length < 3)
                  }
                  onClick={() =>
                    mutation.mutate({
                      path: `/work-sessions/reviews/${record.id}`,
                      body: { decision, reason },
                    })
                  }
                >
                  {decision === 'APPROVED'
                    ? 'Approve work'
                    : decision === 'REJECTED'
                      ? 'Reject work'
                      : 'Request clarification'}
                </button>
              ),
            )}
          </div>
        </>
      )}
      {own && record.status !== 'SUPERSEDED' && (
        <button onClick={() => setEditing(!editing)}>
          Correct / clarify shift
        </button>
      )}
      {own && editing && (
        <form
          className="work-review-form"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            mutation.mutate({
              path: `/work-sessions/reviews/${record.id}/revisions`,
              body: {
                summary: data.get('summary'),
                ghrrRateId: data.get('ghrrRateId') || null,
                ventureId: data.get('ventureId'),
                timeIn: new Date(
                  String(data.get('timeIn')) + ':00+08:00',
                ).toISOString(),
                timeOut: new Date(
                  String(data.get('timeOut')) + ':00+08:00',
                ).toISOString(),
                reason: data.get('reason'),
              },
            });
          }}
        >
          <label>
            Correct venture
            <select name="ventureId" defaultValue={record.ventureId} required>
              {options?.ventures.map((venture) => (
                <option key={venture.id} value={venture.id}>
                  {venture.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Work role / GHRR
            <select name="ghrrRateId" defaultValue="">
              <option value="">Keep applicable rate</option>
              {options?.rates.map((rate) => (
                <option key={rate.id} value={rate.id}>
                  {rate.roleName} · {rate.hourlyRate} credits/hour
                </option>
              ))}
            </select>
          </label>
          <label>
            Correct Time In (Manila)
            <input
              name="timeIn"
              type="datetime-local"
              required
              defaultValue={manilaInput(record.timeIn)}
            />
          </label>
          <label>
            Correct Time Out (Manila)
            <input
              name="timeOut"
              type="datetime-local"
              required
              defaultValue={manilaInput(record.timeOut)}
            />
          </label>
          <label>
            Updated summary
            <textarea
              name="summary"
              minLength={10}
              maxLength={2000}
              required
              defaultValue={record.summary}
            />
          </label>
          <label>
            Correction reason
            <textarea name="reason" required minLength={3} maxLength={1000} />
          </label>
          <button disabled={mutation.isPending}>
            Save revision for new review
          </button>
        </form>
      )}
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
    </details>
  );
}

function manilaInput(value: string) {
  return new Date(new Date(value).getTime() + 8 * 3600000)
    .toISOString()
    .slice(0, 16);
}
