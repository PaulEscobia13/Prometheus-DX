import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RegistryGate } from './RegistryGate';

const mocks = vi.hoisted(() => ({ role: 'ADMINISTRATOR' }));
vi.mock('../auth/auth-context', () => ({
  useAuth: () => ({
    member: { workspaceRole: mocks.role },
    session: { access_token: 'test' },
  }),
}));
vi.mock('../registry/RegistryPage', () => ({
  RegistryPage: ({ membersOnly }: { membersOnly: boolean }) => (
    <div>{membersOnly ? 'Workspace directory' : 'Combined directory'}</div>
  ),
}));

beforeEach(() => {
  mocks.role = 'ADMINISTRATOR';
});

describe('Registry access', () => {
  it('opens workspace member administration for administrators', () => {
    render(<RegistryGate />);
    expect(screen.getByText('Workspace directory')).toBeVisible();
  });

  it('keeps workspace member administration unavailable to other members', () => {
    mocks.role = 'MEMBER';
    render(<RegistryGate />);
    expect(
      screen.getByRole('heading', { name: 'Registry access required' }),
    ).toBeVisible();
    expect(screen.queryByText('Workspace directory')).not.toBeInTheDocument();
  });
});
