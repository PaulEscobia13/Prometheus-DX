import { VentureModal } from './VentureModal';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GhrrInput,
  GhrrView,
  IdResponse,
} from '../../../shared/contracts/work-contribution';
import { apiFetch } from '../../lib/api';

export function GhrrPanel({
  ventureId,
  accessToken,
  admin,
  active,
}: {
  ventureId: string;
  accessToken?: string;
  admin: boolean;
  active: boolean;
}) {
  const client = useQueryClient();
  const path = `/ventures/${ventureId}/ghrr`;
  const rates = useQuery({
    queryKey: ['ghrr', ventureId, accessToken],
    queryFn: () => apiFetch(path, GhrrView, { accessToken }),
  });
  const [editing, setEditing] = useState(false);
  const [memberId, setMemberId] = useState('');
  const [market, setMarket] = useState('');
  const [actual, setActual] = useState('0');
  const [multiplier, setMultiplier] = useState('2');
  const [roleName, setRoleName] = useState('');
  const weeklyMinutes =
    rates.data?.members
      .find((member) => member.id === memberId)
      ?.schedule.find(
        (entry) => entry.role === (roleName.trim() || 'General').toLowerCase(),
      )?.minutes ?? 0;
  const hours = (weeklyMinutes * 52) / 60;
  const [error, setError] = useState('');
  const mutation = useMutation({
    mutationFn: (body: ReturnType<typeof GhrrInput.parse>) =>
      apiFetch(path, IdResponse, { method: 'POST', accessToken, body }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['ghrr', ventureId] });
      setEditing(false);
    },
  });
  const preview =
    ((Number(market) - Number(actual)) * 12 * Number(multiplier)) /
    Number(hours);
  return (
    <div className="venture-overview">
      <section className="registry-panel">
        <h2>Dynamic GHRR</h2>
        <details className="venture-rate-formula">
          <summary>How rates are calculated</summary>
          <p>
            ((Monthly market compensation − Monthly actual compensation) × 12 ×
            Multiplier) ÷ Annual hours
          </p>
        </details>
        {rates.isPending && <p role="status">Loading rates…</p>}
        {rates.isError && (
          <p role="alert">
            {rates.error.message}{' '}
            <button onClick={() => void rates.refetch()}>Retry</button>
          </p>
        )}
        {mutation.isSuccess && <p role="status">GHRR rate saved.</p>}
        {admin && active && rates.data && (
          <div className="venture-rate-list">
            {rates.data.members.map((member) => (
              <section className="venture-rate-member" key={member.id}>
                <h3>{member.name}</h3>
                <div className="venture-rate-actions">
                  {member.roles.map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="registry-secondary-button"
                      aria-label={`Configure ${role} rate`}
                      data-ghrr-configure={member.id + '-' + role}
                      onClick={() => {
                        const latest = rates.data.rates.find(
                          (rate) =>
                            rate.memberId === member.id &&
                            (rate.roleName ?? 'General').toLowerCase() ===
                              role.toLowerCase(),
                        );
                        setMemberId(member.id);
                        setRoleName(role);
                        setMarket(latest?.marketMonthly ?? '');
                        setActual(latest?.actualMonthly ?? '0');
                        setMultiplier(latest?.multiplier ?? '2');
                        mutation.reset();
                        setError('');
                        setEditing(true);
                      }}
                    >
                      {role === 'DEVOPS' ? 'DevOps' : role}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
        {admin && active && rates.data && editing && (
          <VentureModal
            restoreFocusTo={`[data-ghrr-configure="${memberId}-${roleName}"]`}
            title="Configure GHRR"
            close={() => setEditing(false)}
          >
            <form
              className="venture-form venture-section-form"
              onSubmit={(event) => {
                event.preventDefault();
                const input = GhrrInput.safeParse({
                  memberId,
                  marketMonthly: market,
                  actualMonthly: actual,
                  multiplier,
                  roleName,
                });
                if (!input.success) {
                  setError(input.error.issues[0]?.message ?? 'Check the rate.');
                  return;
                }
                setError('');
                mutation.mutate(input.data);
              }}
            >
              <p>
                {
                  rates.data.members.find((member) => member.id === memberId)
                    ?.name
                }{' '}
                · {roleName}
              </p>
              <label>
                Monthly market compensation (PHP)
                <input
                  required
                  inputMode="decimal"
                  value={market}
                  onChange={(event) => setMarket(event.target.value)}
                />
              </label>
              <label>
                Monthly actual compensation (PHP)
                <input
                  required
                  inputMode="decimal"
                  value={actual}
                  onChange={(event) => setActual(event.target.value)}
                />
              </label>
              <div className="venture-rate-fields">
                <label>
                  Multiplier
                  <input
                    required
                    inputMode="decimal"
                    value={multiplier}
                    onChange={(event) => setMultiplier(event.target.value)}
                  />
                </label>
                <p>
                  Annual scheduled hours:{' '}
                  {hours
                    ? hours.toLocaleString('en-PH', {
                        maximumFractionDigits: 2,
                      })
                    : '—'}
                </p>
              </div>
              {!hours && memberId && (
                <p>
                  Assign planned hours to this venture and role in{' '}
                  <a href="/schedule">Schedule</a>.
                </p>
              )}
              {hours > 0 && (
                <p>
                  Save a new rate after changing planned hours. Existing shifts
                  keep their recorded rate.
                </p>
              )}
              <output>
                GHRR:{' '}
                {market && Number.isFinite(preview) && preview >= 0
                  ? preview.toLocaleString('en-PH', {
                      maximumFractionDigits: 8,
                    })
                  : '—'}{' '}
                credits/hour
              </output>
              <button
                className="registry-primary-button"
                disabled={mutation.isPending || !hours}
              >
                Save GHRR rate
              </button>
              {(error || mutation.error) && (
                <p role="alert">{error || mutation.error?.message}</p>
              )}
              {mutation.isSuccess && <p role="status">GHRR rate saved.</p>}
            </form>
          </VentureModal>
        )}
      </section>
      <section className="registry-panel venture-rate-history">
        <h2>Rate history</h2>
        <p>
          Shifts use the rate effective at Time In. Approved credits retain
          their recorded rate.
        </p>
        {rates.data && !rates.data.rates.length && (
          <p>No GHRR rates configured.</p>
        )}
        {rates.data?.rates.map((rate) => (
          <article key={rate.id}>
            <h3>
              {rates.data.members.find((member) => member.id === rate.memberId)
                ?.name ?? 'Past member'}{' '}
              · {rate.roleName}
            </h3>
            <p>
              {Number(rate.hourlyRate).toLocaleString('en-PH', {
                maximumFractionDigits: 8,
              })}{' '}
              credits/hour · From{' '}
              {new Date(rate.effectiveFrom).toLocaleDateString('en-PH', {
                timeZone: 'Asia/Manila',
                dateStyle: 'medium',
              })}
            </p>
            <small>
              Market ₱{rate.marketMonthly}/month · Actual ₱{rate.actualMonthly}
              /month · {rate.multiplier}× · {rate.annualHours} hours/year
            </small>
          </article>
        ))}
      </section>
    </div>
  );
}
