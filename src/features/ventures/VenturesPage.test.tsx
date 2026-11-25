import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultVentureRoles } from '../../../shared/contracts/venture';
import { ApiRequestError } from '../../lib/api';
import { VenturesPage } from './VenturesPage';

const mocks = vi.hoisted(() => ({ api: vi.fn(), auth: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  apiFetch: mocks.api,
}));
vi.mock('../auth/auth-context', () => ({ useAuth: mocks.auth }));
const venture = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Parkey',
  shortLabel: 'PK',
  status: 'ACTIVE',
  parentId: null,
  description: null,
  canManage: true,
  canManageMembers: true,
  canGrantPermissions: true,
};
function mount(
  path = '/ventures',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/ventures/:ventureId?" element={<VenturesPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  mocks.api.mockReset();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  mocks.auth.mockReturnValue({
    member: { id: 'actor', workspaceRole: 'ADMINISTRATOR' },
    session: { access_token: 'test-token' },
  });
});
describe('VenturesPage', () => {
  it('shows an empty state and limits create to administrators', async () => {
    mocks.auth.mockReturnValue({
      member: { id: 'actor', workspaceRole: 'MEMBER' },
      session: { access_token: 'test-token' },
    });
    mocks.api.mockResolvedValue([]);
    mount();
    expect(await screen.findByText(/No ventures yet/)).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Create venture' }),
    ).not.toBeInTheDocument();
  });
  it('creates a venture with bounded form fields and optional parent', async () => {
    mocks.api.mockImplementation(
      (path: string, _schema: unknown, options: { method?: string }) =>
        Promise.resolve(options?.method ? { id: venture.id } : []),
    );
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Create venture' }));
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Parkey' },
    });
    fireEvent.change(screen.getByLabelText('Short label'), {
      target: { value: 'PK' },
    });
    fireEvent.submit(screen.getByLabelText('Name').closest('form')!);
    expect(
      mocks.api.mock.calls.some((call) => call[2]?.method === 'POST'),
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm creation' }));
    expect(
      await screen.findByRole('heading', { name: 'Venture created' }),
    ).toBeVisible();
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(
        '/ventures',
        expect.anything(),
        expect.objectContaining({
          method: 'POST',
          body: {
            name: 'Parkey',
            shortLabel: 'PK',
            description: null,
            parentId: null,
            status: 'ACTIVE',
          },
        }),
      ),
    );
  });
  it('shows multiple roles and explicit history without implying issued shares', async () => {
    mocks.api.mockImplementation((path: string) =>
      Promise.resolve(
        path === '/ventures'
          ? [venture]
          : path.endsWith('/ghrr')
            ? { rates: [], members: [] }
            : {
                venture,
                availableRoles: defaultVentureRoles,
                candidates: [],
                history: [],
                members: [
                  {
                    id: 'm',
                    memberId: '22222222-2222-4222-8222-222222222222',
                    fullName: 'Paul',
                    roles: ['CEO', 'CTO'],
                    founder: true,
                    active: true,
                    permissions: [],
                    joinedAt: '2026-11-15T00:00:00Z',
                    endedAt: null,
                    memberStatus: 'ACTIVE',
                  },
                ],
              },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('link', { name: /Parkey/ }));
    const sections = await screen.findByRole('navigation', {
      name: 'Venture sections',
    });
    fireEvent.click(sections.querySelector('a[href$="tab=members"]')!);
    expect(await screen.findByText('CEO, CTO')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: 'Add member' }));
    fireEvent.change(screen.getByRole('combobox', { name: /^Member$/ }), {
      target: { value: '22222222-2222-4222-8222-222222222222' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save membership' }));
    await waitFor(() =>
      expect(mocks.api).toHaveBeenCalledWith(
        `/ventures/${venture.id}/members`,
        expect.anything(),
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            memberId: '22222222-2222-4222-8222-222222222222',
            roles: ['CEO', 'CTO'],
          }),
        }),
      ),
    );
  });
  it('creates a role and offers it in the membership editor', async () => {
    let availableRoles: string[] = [...defaultVentureRoles];
    mocks.api.mockImplementation(
      async (
        path: string,
        _schema: unknown,
        options?: { body?: { name: string } },
      ) => {
        if (path === '/ventures') return [venture];
        if (path.endsWith('/ghrr')) return { rates: [], members: [] };
        if (path.endsWith('/roles') && options?.body) {
          availableRoles = [...availableRoles, options.body.name];
          return { id: venture.id };
        }
        return {
          venture,
          availableRoles,
          candidates: [],
          history: [],
          members: [],
        };
      },
    );
    mount();
    fireEvent.click(await screen.findByRole('link', { name: /Parkey/ }));
    fireEvent.click(
      await screen.findByRole('link', { name: 'Members & roles' }),
    );
    fireEvent.click(await screen.findByRole('link', { name: 'Add role' }));
    fireEvent.change(screen.getByLabelText('Role name'), {
      target: { value: 'Design Lead' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save role' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Add venture role' }),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.api).toHaveBeenCalledWith(
      `/ventures/${venture.id}/roles`,
      expect.anything(),
      expect.objectContaining({
        method: 'POST',
        body: { name: 'Design Lead' },
      }),
    );
    fireEvent.click(screen.getByRole('link', { name: 'Add member' }));
    expect(screen.getByRole('checkbox', { name: 'Design Lead' })).toBeVisible();
  });
  it('shows a readable request failure and retry', async () => {
    mocks.api.mockRejectedValue(new Error('offline'));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ventures could not be loaded',
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  });
  it('distinguishes a failed refresh from losing access to a cached venture', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const queryKey = ['venture', venture.id, 'actor'];
    client.setQueryData(queryKey, {
      venture,
      availableRoles: defaultVentureRoles,
      candidates: [],
      history: [],
      members: [],
    });
    mocks.api.mockImplementation(async (path: string) => {
      if (path === '/ventures') return [venture];
      if (path.endsWith('/ghrr')) return { rates: [], members: [] };
      throw new ApiRequestError('Offline', 503);
    });
    mount(`/ventures/${venture.id}?tab=members`, client);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t refresh venture details.',
    );
    expect(screen.getByRole('heading', { name: 'Venture team' })).toBeVisible();
    mocks.api.mockRejectedValue(new ApiRequestError('Unavailable', 404));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'no longer have access',
      ),
    );
    expect(
      screen.queryByRole('heading', { name: 'Venture team' }),
    ).not.toBeInTheDocument();
  });
});
