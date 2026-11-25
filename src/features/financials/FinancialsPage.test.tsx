import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FinancialsPage } from './FinancialsPage';
const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../lib/api', () => ({ apiFetch: mocks.api }));
vi.mock('../auth/auth-context', () => ({
  useAuth: () => ({ session: { access_token: 'token' } }),
}));
const id = '11111111-1111-4111-8111-111111111111';
const view = {
  venture: { id, name: 'Parkey', status: 'ACTIVE' },
  canPost: false,
  canClaim: true,
  members: [{ id: 'm', name: 'Paul' }],
  balance: '10000.00',
  inflows: '10000.00',
  outflows: '0.00',
  cashCredits: '0.00',
  credits: [],
  transactions: [],
};
function mount() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={['/financials']}>
        <FinancialsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  mocks.api.mockReset();
  mocks.api.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/financials'
        ? { ventures: [{ id, name: 'Parkey', status: 'ACTIVE' }] }
        : view,
    ),
  );
});
describe('FinancialsPage', () => {
  it('distinguishes wallet balance and credits and limits founder transaction choices', async () => {
    mount();
    expect(
      (await screen.findAllByText('₱10,000.00', { selector: 'strong' }))[0],
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '+ Add entry' }));
    expect(
      screen.getByRole('button', { name: 'Income' }),
    ).toBeEnabled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Expense' }),
    );
    expect(screen.getByRole('button', { name: 'Expense' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByLabelText('Transaction type')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Cash contribution' }),
    );
    expect(
      screen.getByRole('dialog', { name: 'Record financial transaction' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Cash contribution' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Deposit' }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Payment method')).toHaveValue('Cash');
    expect(
      screen.getByLabelText('Payment method').querySelector('option[value=""]'),
    ).toBeNull();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });
  it('shows financial-access empty state', async () => {
    mocks.api.mockResolvedValue({ ventures: [] });
    mount();
    expect(
      await screen.findByRole('heading', {
        name: 'No financial accounts available',
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '+ Add entry' }),
    ).not.toBeInTheDocument();
  });
  it('keeps archived accounts read-only', async () => {
    mocks.api.mockImplementation((path: string) =>
      Promise.resolve(
        path === '/financials'
          ? { ventures: [{ id, name: 'Parkey', status: 'ARCHIVED' }] }
          : {
              ...view,
              venture: { ...view.venture, status: 'ARCHIVED' },
              canPost: false,
              canClaim: false,
            },
      ),
    );
    mount();
    expect(
      await screen.findByText('Archived account · read-only'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '+ Add entry' }),
    ).not.toBeInTheDocument();
  });
  it('shows backend failures and provides retry', async () => {
    mocks.api.mockRejectedValue(new Error('Financial account unavailable'));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Financial account unavailable',
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  });
});
