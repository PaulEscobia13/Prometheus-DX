import { useState } from 'react';
import { getSupabaseClient } from '../../lib/supabase';

type TrialAccount = { name: string; email: string; password: string };

export function LocalTrialAccountSwitcher({ email }: { email: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const accounts = getLocalTrialAccounts();
  if (!accounts.length) return null;

  async function switchAccount(account: TrialAccount) {
    const client = getSupabaseClient();
    if (!client) return;
    setPending(true);
    setError('');
    try {
      const result = await client.auth.signInWithPassword({
        email: account.email,
        password: account.password,
      });
      if (result.error) throw result.error;
      window.location.assign('/workspace');
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Account switch failed.',
      );
      setPending(false);
    }
  }

  return (
    <section className="profile-photo-row" aria-label="Local trial accounts">
      <h3>Local trial accounts</h3>
      <label className="profile-settings-field">
        <span>Switch account</span>
        <select
          value={email}
          disabled={pending}
          onChange={(event) => {
            const account = accounts.find(
              (entry) => entry.email === event.target.value,
            );
            if (account) void switchAccount(account);
          }}
        >
          {!accounts.some((account) => account.email === email) && (
            <option value={email}>{email}</option>
          )}
          {accounts.map((account) => (
            <option key={account.email} value={account.email}>
              {account.name}
            </option>
          ))}
        </select>
      </label>
      {pending && <p role="status">Switching account…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function getLocalTrialAccounts(): TrialAccount[] {
  if (
    !import.meta.env.DEV ||
    !['localhost', '127.0.0.1'].includes(window.location.hostname)
  )
    return [];
  try {
    const authUrl = new URL(import.meta.env.VITE_SUPABASE_URL ?? '');
    if (!['localhost', '127.0.0.1'].includes(authUrl.hostname)) return [];
    const raw: unknown = JSON.parse(
      import.meta.env.VITE_LOCAL_TRIAL_ACCOUNTS ?? '[]',
    );
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (entry): entry is TrialAccount =>
        entry &&
        typeof entry.name === 'string' &&
        typeof entry.email === 'string' &&
        typeof entry.password === 'string',
    );
  } catch {
    return [];
  }
}
