import { useState } from 'react';

type Rate = {
  id: string;
  ventureId: string;
  roleName: string;
  hourlyRate: string;
};
export function VentureTimeInChoice({
  ventures,
  rates,
  starting,
  error,
  onStart,
}: {
  ventures: { id: string; name: string }[];
  rates: Rate[];
  starting: boolean;
  error?: string;
  onStart: (ventureId: string, projectId: null, rateId: string | null) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const venture = ventures.find((v) => v.id === selected);
  const roleRates = rates.filter((r) => r.ventureId === selected);
  return (
    <div className="work-review-form">
      <p>
        {venture ? `Choose your role for ${venture.name}.` : 'Which venture?'}
      </p>
      {venture ? (
        <>
          <button
            type="button"
            disabled={starting}
            onClick={() => setSelected(null)}
          >
            ← All ventures
          </button>
          <div
            className="work-venture-choices"
            role="group"
            aria-label="Work role"
          >
            {roleRates.map((rate) => (
              <button
                type="button"
                key={rate.id}
                disabled={starting}
                onClick={() => onStart(venture.id, null, rate.id)}
              >
                <strong>{rate.roleName}</strong>
                <span>
                  {Number(rate.hourlyRate).toLocaleString('en-PH')} credits/hour
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div
          className="work-venture-choices"
          role="group"
          aria-label="Work venture"
        >
          {ventures.map((v) => (
            <button
              type="button"
              key={v.id}
              data-venture-id={v.id}
              disabled={starting}
              onClick={() => {
                const choices = rates.filter((r) => r.ventureId === v.id);
                if (choices.length > 1) setSelected(v.id);
                else onStart(v.id, null, choices[0]?.id ?? null);
              }}
            >
              <strong>{v.name}</strong>
              <span>Time in →</span>
            </button>
          ))}
        </div>
      )}
      {!ventures.length && (
        <p>
          An admin must assign you to an active venture before you can Time In.
        </p>
      )}
      {starting && <p role="status">Starting Time In…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
