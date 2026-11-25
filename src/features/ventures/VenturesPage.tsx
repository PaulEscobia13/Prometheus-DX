import { VentureModal } from './VentureModal';
import { GhrrPanel } from './GhrrPanel';
import { VentureEquityPanel } from './VentureEquityPanel';
import { useState } from 'react';
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CreateVentureRoleSchema,
  defaultVentureRoles,
  VentureDetailSchema,
  VentureWriteResponseSchema,
  VentureMembershipRequestSchema,
  VentureSettingsSchema,
  type VentureDetail,
  type VentureSettings,
} from '../../../shared/contracts/venture';
import { ApiRequestError, apiFetch } from '../../lib/api';
import { venturesQuery } from './venture-queries';
import { useAuth } from '../auth/auth-context';
import '../registry/registry.css';
import './ventures.css';

const tabs = [
  ['overview', 'Overview'],
  ['members', 'Members & roles'],
  ['equity', 'Equity'],
] as const;

function formatCredits(credits: string) {
  const [whole, fraction] = credits.split('.');
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    (fraction ? '.' + fraction : '')
  );
}

function Status({ status }: { status: VentureSettings['status'] }) {
  return (
    <span className="venture-status" data-active={status === 'ACTIVE'}>
      {status === 'ACTIVE' ? 'Active' : 'Archived'}
    </span>
  );
}

export function VenturesPage() {
  const { ventureId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { session, member } = useAuth();
  const accessToken = session?.access_token;
  const client = useQueryClient();
  const admin = member?.workspaceRole === 'ADMINISTRATOR';
  const [dialog, setDialog] = useState<'create' | 'edit' | null>(null);
  const [createdId, setCreatedId] = useState('');
  const closeDialog = () => {
    setDialog(null);
    setCreatedId('');
  };
  const list = useQuery(venturesQuery(member?.id, accessToken));
  const detail = useQuery({
    queryKey: ['venture', ventureId, member?.id],
    enabled: Boolean(ventureId),
    queryFn: () =>
      apiFetch(`/ventures/${ventureId}`, VentureDetailSchema, { accessToken }),
  });
  const refresh = () => client.invalidateQueries();
  const accessLost =
    detail.error instanceof ApiRequestError &&
    (detail.error.statusCode === 403 || detail.error.statusCode === 404);
  const value = accessLost ? undefined : detail.data;
  const venture = value?.venture;
  const requestedTab = params.get('tab');
  const tabParam = requestedTab === 'contribution' ? 'members' : requestedTab;
  const [tab, sectionTitle] = tabs.find(([id]) => id === tabParam) ?? tabs[0];
  const canManageMembers =
    venture?.canManageMembers && venture.status === 'ACTIVE';
  const memberEditor =
    requestedTab === 'members' &&
    params.get('mode') === 'edit' &&
    canManageMembers;
  const roleEditor =
    tab === 'members' && params.get('mode') === 'role' && canManageMembers;
  const roleMode = params.get('mode');
  const selectedRole = params.get('role');
  const customRoles = value?.availableRoles.filter(
    (role) => !defaultVentureRoles.some((builtIn) => builtIn === role),
  );
  const editingRole =
    tab === 'members' &&
    canManageMembers &&
    selectedRole !== null &&
    customRoles?.includes(selectedRole) &&
    (roleMode === 'rename-role' || roleMode === 'delete-role');
  const equityEditor =
    tab === 'equity' &&
    params.get('mode') === 'edit' &&
    admin &&
    venture?.status === 'ACTIVE';
  const creditsByMember = new Map(
    value?.workCredits?.workers.map((worker) => [worker.memberId, worker.credits]),
  );
  const founders = value?.members
    .filter((m) => m.active && m.founder)
    .map((m) => m.fullName);
  const parent = list.data?.find((v) => v.id === venture?.parentId);
  const current = dialog === 'edit' ? venture : undefined;
  const changeRole = async (
    method: 'POST' | 'PATCH' | 'DELETE',
    body?: { name: string },
  ) => {
    if (!venture) return;
    const query =
      method === 'POST'
        ? ''
        : '?' + new URLSearchParams({ name: selectedRole ?? '' });
    await apiFetch(
      `/ventures/${venture.id}/roles${query}`,
      VentureWriteResponseSchema,
      { method, accessToken, body },
    );
    await client.invalidateQueries({
      queryKey: ['venture', venture.id, member?.id],
    });
    void navigate('?tab=members', { replace: true });
  };

  return (
    <section className="venture-page">
      {ventureId && (
        <Link
          className="venture-back"
          to="/ventures"
        >
          ? All ventures
        </Link>
      )}
      <header className="workspace-page-header">
        <div className="workspace-page-heading">
          <h1>{venture ? `${venture.name} · ${sectionTitle}` : 'Ventures'}</h1>
        </div>
      </header>

      {!ventureId && (
        <section
          className="registry-panel venture-directory"
          aria-label="Venture directory"
        >
          <header className="venture-section-heading">
            <h2>Venture directory</h2>
            {admin && (
              <button
                className="registry-primary-button"
                onClick={() => {
                  setCreatedId('');
                  setDialog('create');
                }}
              >
                Create venture
              </button>
            )}
          </header>
          {list.isPending && <p role="status">Loading ventures...</p>}
          {list.isError && (
            <div className="venture-query-notice" role="alert">
              <p>Ventures could not be loaded.</p>
              <button
                className="registry-secondary-button"
                type="button"
                onClick={() => void list.refetch()}
              >
                Retry
              </button>
            </div>
          )}
          {list.isSuccess && list.data.length === 0 && <p>No ventures yet.</p>}
          <div className="venture-list">
            {list.data?.map((v) => (
              <Link className="venture-row" key={v.id} to={`/ventures/${v.id}`}>
                <span>
                  <strong>{v.name}</strong>
                  {v.description && <small>{v.description}</small>}
                </span>
                <Status status={v.status} />
                <span className="venture-chevron" aria-hidden="true">
                  ›
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {ventureId && detail.isPending && (
        <p role="status">Loading venture details...</p>
      )}
      {ventureId && detail.isError && (
        <div className="venture-query-notice" role="alert">
          <p>
            {value
              ? 'Couldn’t refresh venture details.'
              : accessLost
                ? 'This venture is unavailable or you no longer have access.'
                : 'Couldn’t load venture details.'}
          </p>
          <button
            type="button"
            className="registry-secondary-button"
            onClick={() => void detail.refetch()}
          >
            Retry
          </button>
        </div>
      )}
      {value && venture && (
        <>
          <nav
              className="registry-settings-tabs venture-tabs"
              aria-label="Venture sections"
            >
              {tabs.map(([id, label]) => (
                <Link
                  key={id}
                  to={
                    id === 'overview' ? `/ventures/${ventureId}` : `?tab=${id}`
                  }
                  aria-current={tab === id ? 'page' : undefined}
                >
                  {label}
                </Link>
              ))}
          </nav>
          {tab === 'overview' && (
            <div className="venture-overview">
              <section className="registry-panel">
                <header className="venture-section-heading">
                  <h2>General information</h2>
                  {venture.canManage && (
                    <button
                      className="registry-primary-button"
                      type="button"
                      onClick={() => setDialog('edit')}
                    >
                      Edit venture
                    </button>
                  )}
                </header>
                <dl className="venture-facts venture-overview-facts">
                  <div>
                    <dt>Parent venture</dt>
                    <dd>
                      {parent ? (
                        <Link to={`/ventures/${parent.id}`}>{parent.name}</Link>
                      ) : venture.parentId ? (
                        'Restricted'
                      ) : (
                        'None'
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Status</dt>
                    <dd>
                      <Status status={venture.status} />
                    </dd>
                  </div>
                  <div>
                    <dt>Description</dt>
                    <dd>{venture.description || 'No description yet.'}</dd>
                  </div>
                  {Boolean(founders?.length) && (
                    <div>
                      <dt>Founders</dt>
                      <dd>{founders?.join(', ')}</dd>
                    </div>
                  )}
                </dl>
              </section>
              <section className="registry-panel">
                <h2>Approved work credits</h2>
                <p>
                  <strong>
                    {formatCredits(value.workCredits?.total ?? '0')}
                  </strong>{' '}
                  total credits
                </p>
                {value.workCredits?.workers.length ? (
                  <div className="venture-table-scroll">
                    <table className="venture-table">
                      <thead>
                        <tr>
                          <th scope="col">Worker</th>
                          <th scope="col">Credits</th>
                        </tr>
                      </thead>
                      <tbody>
                        {value.workCredits.workers.map((worker) => (
                          <tr key={worker.memberId}>
                            <th scope="row">{worker.name}</th>
                            <td>{formatCredits(worker.credits)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p>No approved work credits yet.</p>
                )}
              </section>
            </div>
          )}
          {tab === 'members' && (
            <>
              {(roleEditor || editingRole) && (
                <VentureModal
                  restoreFocusTo='a[href$="?tab=members&mode=role"]'
                  title={
                    roleEditor
                      ? 'Add venture role'
                      : roleMode === 'rename-role'
                        ? 'Rename venture role'
                        : 'Delete venture role'
                  }
                  close={() => void navigate('?tab=members', { replace: true })}
                >
                  {roleMode === 'delete-role' && selectedRole !== null ? (
                    <DeleteRoleForm
                      role={selectedRole}
                      remove={() => changeRole('DELETE')}
                      cancel={() =>
                        void navigate('?tab=members', { replace: true })
                      }
                    />
                  ) : (
                    <RoleForm
                      key={roleEditor ? 'new' : selectedRole}
                      initialName={roleEditor ? '' : (selectedRole ?? '')}
                      save={(body) =>
                        changeRole(roleEditor ? 'POST' : 'PATCH', body)
                      }
                      cancel={() =>
                        void navigate('?tab=members', { replace: true })
                      }
                    />
                  )}
                </VentureModal>
              )}
              {memberEditor && (
                <VentureModal
                  restoreFocusTo={`a[href$="?tab=members&mode=edit${params.get('member') ? '&member=' + params.get('member') : ''}"]`}
                  title={
                    params.has('member')
                      ? 'Edit venture membership'
                      : 'Add venture member'
                  }
                  close={() => void navigate('?tab=members', { replace: true })}
                >
                  <MembershipForm
                    key={venture.id + (params.get('member') ?? '')}
                    detail={value}
                    initialMemberId={params.get('member') ?? ''}
                    save={async (body) => {
                      await apiFetch(
                        `/ventures/${venture.id}/members`,
                        VentureWriteResponseSchema,
                        { method: 'POST', accessToken, body },
                      );
                      await refresh();
                      void navigate('?tab=members');
                    }}
                  />
                </VentureModal>
              )}

              <div className="venture-overview">
                <section className="registry-panel venture-roster">
                  <header className="venture-section-heading">
                    <h2>Venture team</h2>
                    {canManageMembers && (
                      <Link
                        className="registry-primary-button venture-action"
                        to="?tab=members&mode=edit"
                      >
                        Add member
                      </Link>
                    )}
                  </header>
                  {value.members.length ? (
                    <div className="venture-table-scroll">
                      <table
                        className="venture-table venture-roster-table"
                        role="table"
                        aria-label="Venture team"
                      >
                        <thead role="rowgroup">
                          <tr role="row">
                            <th scope="col">Member</th>
                            <th scope="col">Operating roles</th>
                            <th scope="col" className="venture-member-credits">Credits</th>
                            <th scope="col">Status</th>
                            <th scope="col">Joined</th>
                            {canManageMembers && <th scope="col">Actions</th>}
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {value.members.map((m) => (
                            <tr key={m.id} role="row">
                              <th scope="row" role="rowheader">
                                {m.fullName}
                                {m.founder && (
                                  <small className="venture-member-founder">
                                    Founder
                                  </small>
                                )}
                              </th>
                              <td className="venture-member-roles" role="cell">
                                {m.roles.map(ventureRoleLabel).join(', ') ||
                                  'Unassigned'}
                              </td>
                              <td className="venture-member-credits" role="cell">
                                <span className="venture-mobile-credit-label" aria-hidden="true">Credits </span>
                                {formatCredits(creditsByMember.get(m.memberId) ?? '0')}
                              </td>
                              <td className="venture-member-state" role="cell">
                                <span
                                  className="venture-member-status"
                                  data-active={
                                    m.active && m.memberStatus === 'ACTIVE'
                                  }
                                >
                                  {m.active
                                    ? m.memberStatus.toLowerCase()
                                    : 'Ended'}
                                </span>
                              </td>
                              <td className="venture-member-joined" role="cell">
                                {new Date(m.joinedAt).toLocaleDateString(
                                  'en-PH',
                                  {
                                    timeZone: 'Asia/Manila',
                                    year: 'numeric',
                                    month: 'short',
                                    day: 'numeric',
                                  },
                                )}
                              </td>
                              {canManageMembers && (
                                <td className="venture-member-edit" role="cell">
                                  <Link
                                    to={`?tab=members&mode=edit&member=${m.memberId}`}
                                    aria-label={`Edit ${m.fullName}`}
                                  >
                                    Edit
                                  </Link>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p>No members assigned.</p>
                  )}
                </section>
                <section className="registry-panel venture-roles-panel">
                  <header className="venture-section-heading">
                    <div>
                      <h2>Available roles</h2>
                    </div>
                    {canManageMembers && (
                      <Link
                        className="registry-secondary-button venture-action"
                        to="?tab=members&mode=role"
                      >
                        Add role
                      </Link>
                    )}
                  </header>
                  <ul
                    className="venture-built-in-roles"
                    aria-label="Built-in roles"
                  >
                    {defaultVentureRoles.map((role) => (
                      <li key={role}>{ventureRoleLabel(role)}</li>
                    ))}
                  </ul>
                  {customRoles && customRoles.length > 0 && (
                    <ul className="venture-role-list" aria-label="Custom roles">
                      {customRoles.map((role) => (
                        <li key={role}>
                          <strong>{role}</strong>
                          {canManageMembers && (
                            <div className="venture-role-actions">
                              <Link
                                aria-label={`Rename ${role}`}
                                to={
                                  '?' +
                                  new URLSearchParams({
                                    tab: 'members',
                                    mode: 'rename-role',
                                    role,
                                  })
                                }
                              >
                                Rename
                              </Link>
                              <Link
                                aria-label={`Delete ${role}`}
                                to={
                                  '?' +
                                  new URLSearchParams({
                                    tab: 'members',
                                    mode: 'delete-role',
                                    role,
                                  })
                                }
                              >
                                Delete
                              </Link>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </>
          )}
          {tab === 'equity' && (
            <VentureEquityPanel
              key={venture.id}
              id={venture.id}
              memberId={member?.id}
              accessToken={accessToken}
              admin={admin}
              active={venture.status === 'ACTIVE'}
              editing={Boolean(equityEditor)}
            />
          )}
          {tab === 'equity' && (
            <details className="registry-panel venture-disclosure">
              <summary>Equity policy notes</summary>
              <p className="venture-policy-copy">
                {value.policies.equity || 'No policy recorded.'}
              </p>
            </details>
          )}
          {tab === 'members' && (
            <GhrrPanel
              key={venture.id}
              ventureId={venture.id}
              accessToken={accessToken}
              admin={admin}
              active={venture.status === 'ACTIVE'}
            />
          )}
          {tab === 'overview' && (
            <details className="registry-panel venture-disclosure">
              <summary>Recent activity</summary>
              {value.history.length > 0 && (
                <div className="venture-table-scroll">
                  <table className="venture-table">
                    <thead>
                      <tr>
                        <th scope="col">Recorded at</th>
                        <th scope="col">Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {value.history.map((event) => (
                        <tr key={event.id}>
                          <td>
                            <time dateTime={event.createdAt}>
                              {new Date(event.createdAt).toLocaleString(
                                'en-PH',
                                {
                                  timeZone: 'Asia/Manila',
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                },
                              )}
                            </time>
                          </td>
                          <td className="venture-activity-label">
                            {event.action.toLowerCase().replaceAll('_', ' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!value.history.length && <p>No recorded changes yet.</p>}
            </details>
          )}
        </>
      )}
      {dialog && (
        <VentureDialog
          current={current}
          ventures={list.data ?? []}
          createdId={createdId}
          close={closeDialog}
          save={async (body) => {
            const result = await apiFetch(
              current ? `/ventures/${current.id}` : '/ventures',
              VentureWriteResponseSchema,
              {
                method: current ? 'PATCH' : 'POST',
                accessToken,
                body,
              },
            );
            if (current) closeDialog();
            else setCreatedId(result.id);
            await refresh();
          }}
          openVenture={(id) => {
            closeDialog();
            void navigate(`/ventures/${id}`);
          }}
        />
      )}
    </section>
  );
}

function VentureDialog({
  current,
  ventures,
  createdId,
  save,
  close,
  openVenture,
}: {
  current?: VentureSettings & { id: string };
  ventures: (VentureSettings & { id: string })[];
  createdId: string;
  save: (values: VentureSettings) => Promise<void>;
  close: () => void;
  openVenture: (id: string) => void;
}) {
  const mutation = useMutation({ mutationFn: save });
  const [review, setReview] = useState<VentureSettings | null>(null);
  const [error, setError] = useState('');
  return (
    <VentureModal
      title={
        createdId
          ? 'Venture created'
          : current
            ? 'Edit venture'
            : review
              ? 'Review venture'
              : 'Create venture'
      }
      close={close}
    >
      <form
        className="venture-form"
        hidden={Boolean(review || createdId)}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const values = VentureSettingsSchema.safeParse({
            name: form.get('name'),
            shortLabel: form.get('shortLabel'),
            description: form.get('description') || null,
            parentId: form.get('parentId') || null,
            status: form.get('status'),
          });
          if (!values.success) {
            setError(
              values.error.issues[0]?.message ?? 'Check venture details.',
            );
            return;
          }
          setError('');
          if (current) mutation.mutate(values.data);
          else setReview(values.data);
        }}
      >
        <label>
          Name
          <input
            name="name"
            required
            maxLength={120}
            defaultValue={current?.name}
          />
        </label>
        <label>
          Short label
          <input
            name="shortLabel"
            required
            maxLength={12}
            defaultValue={current?.shortLabel}
          />
        </label>
        <label>
          Description
          <textarea
            name="description"
            maxLength={2000}
            defaultValue={current?.description ?? ''}
          />
        </label>
        <label>
          Parent venture
          <select name="parentId" defaultValue={current?.parentId ?? ''}>
            <option value="">No parent venture</option>
            {current?.parentId &&
              !ventures.some(
                (v) => v.id === current.parentId && v.status === 'ACTIVE',
              ) && <option value={current.parentId}>Current parent</option>}
            {ventures
              .filter((v) => v.id !== current?.id && v.status === 'ACTIVE')
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Status
          <select name="status" defaultValue={current?.status ?? 'ACTIVE'}>
            <option value="ACTIVE">Active</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        </label>
        <button
          className="registry-primary-button"
          disabled={mutation.isPending}
        >
          {current ? 'Save venture' : 'Review venture'}
        </button>
      </form>
      {review && (
        <dl className="venture-facts">
          <div>
            <dt>Name</dt>
            <dd>{review.name}</dd>
          </div>
          <div>
            <dt>Short label</dt>
            <dd>{review.shortLabel}</dd>
          </div>
          <div>
            <dt>Description</dt>
            <dd>{review.description || 'None'}</dd>
          </div>
          <div>
            <dt>Parent venture</dt>
            <dd>
              {ventures.find((v) => v.id === review.parentId)?.name ?? 'None'}
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <Status status={review.status} />
            </dd>
          </div>
        </dl>
      )}
      {(error || mutation.error) && (
        <p role="alert">{error || mutation.error?.message}</p>
      )}
      {review && !createdId && (
        <footer className="registry-dialog-actions">
          <button
            className="registry-secondary-button"
            onClick={() => {
              mutation.reset();
              setReview(null);
            }}
            disabled={mutation.isPending}
          >
            Back
          </button>
          <button
            className="registry-primary-button"
            onClick={() => mutation.mutate(review)}
            disabled={mutation.isPending}
          >
            {mutation.isPending ? 'Creating…' : 'Confirm creation'}
          </button>
        </footer>
      )}
      {createdId && (
        <button
          className="registry-primary-button"
          onClick={() => openVenture(createdId)}
        >
          Open venture
        </button>
      )}
    </VentureModal>
  );
}

function ventureRoleLabel(role: string) {
  return role === 'DEVOPS' ? 'DevOps' : role;
}

function RoleForm({
  initialName,
  save,
  cancel,
}: {
  initialName: string;
  save: (body: { name: string }) => Promise<void>;
  cancel: () => void;
}) {
  const [error, setError] = useState('');
  const mutation = useMutation({ mutationFn: save });
  return (
    <form
      className="venture-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (mutation.isPending) return;
        const data = new FormData(event.currentTarget);
        const result = CreateVentureRoleSchema.safeParse({
          name: data.get('name'),
        });
        mutation.reset();
        setError(result.success ? '' : result.error.issues[0].message);
        if (result.success) mutation.mutate(result.data);
      }}
    >
      <label>
        Role name
        <input name="name" required maxLength={80} defaultValue={initialName} />
      </label>
      {(error || mutation.error) && (
        <p role="alert">{error || mutation.error?.message}</p>
      )}
      <div className="registry-dialog-actions">
        <button
          className="registry-secondary-button"
          type="button"
          onClick={cancel}
          disabled={mutation.isPending}
        >
          Cancel
        </button>
        <button
          className="registry-primary-button"
          type="submit"
          disabled={mutation.isPending}
        >
          {mutation.isPending ? 'Saving...' : 'Save role'}
        </button>
      </div>
    </form>
  );
}

function DeleteRoleForm({
  role,
  remove,
  cancel,
}: {
  role: string;
  remove: () => Promise<void>;
  cancel: () => void;
}) {
  const mutation = useMutation({ mutationFn: remove });
  return (
    <div className="venture-form">
      <p>Delete “{role}” from this venture’s role picker?</p>
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
      <div className="registry-dialog-actions">
        <button
          className="registry-secondary-button"
          type="button"
          onClick={cancel}
          disabled={mutation.isPending}
        >
          Cancel
        </button>
        <button
          className="registry-danger-button"
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
        >
          {mutation.isPending ? 'Deleting...' : 'Delete role'}
        </button>
      </div>
    </div>
  );
}

function MembershipForm({
  detail,
  initialMemberId,
  save,
}: {
  detail: VentureDetail;
  initialMemberId: string;
  save: (
    values: ReturnType<typeof VentureMembershipRequestSchema.parse>,
  ) => Promise<void>;
}) {
  const [memberId, setMemberId] = useState(initialMemberId);
  const existing = detail.members.find((m) => m.memberId === memberId);
  const mutation = useMutation({ mutationFn: save });
  const [error, setError] = useState('');
  const candidates = new Map(
    [
      ...detail.candidates,
      ...detail.members.map((m) => ({ id: m.memberId, fullName: m.fullName })),
    ].map((m) => [m.id, m]),
  );
  return (
    <form
      className="venture-form venture-section-form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const parsed = VentureMembershipRequestSchema.safeParse({
          memberId,
          founder: form.has('founder'),
          roles: form.getAll('roles'),
          permissions: [],
          active: form.get('active') === 'true',
        });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? 'Check membership.');
          return;
        }
        setError('');
        mutation.mutate(parsed.data);
      }}
    >
      <label>
        Member
        <select
          required
          value={memberId}
          onChange={(e) => {
            setMemberId(e.target.value);
            mutation.reset();
          }}
        >
          <option value="">Choose member</option>
          {[...candidates.values()].map((m) => (
            <option key={m.id} value={m.id}>
              {m.fullName}
            </option>
          ))}
        </select>
      </label>
      <fieldset
        className="venture-membership-fields"
        key={memberId}
        disabled={!memberId || mutation.isPending}
      >
        <fieldset className="venture-role-picker">
          <legend>Operating roles</legend>
          <div className="venture-role-options">
            {detail.availableRoles.map((role) => (
              <label key={role}>
                <input
                  type="checkbox"
                  name="roles"
                  value={role}
                  defaultChecked={existing?.roles.includes(role)}
                />
                {ventureRoleLabel(role)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="venture-membership-options">
          <label>
            Membership status
            <select
              name="active"
              defaultValue={existing && !existing.active ? 'false' : 'true'}
            >
              <option value="true">Active</option>
              <option value="false">Ended</option>
            </select>
          </label>
          <label className="venture-founder-option">
            <input
              type="checkbox"
              name="founder"
              defaultChecked={existing?.founder}
            />
            Founder
          </label>
        </div>
      </fieldset>
      {(error || mutation.error) && (
        <p role="alert">{error || mutation.error?.message}</p>
      )}
      <div className="registry-dialog-actions">
        <Link
          className="registry-secondary-button venture-action"
          to="?tab=members"
        >
          Cancel
        </Link>
        <button
          className="registry-primary-button"
          disabled={!memberId || mutation.isPending}
        >
          {mutation.isPending ? 'Saving...' : 'Save membership'}
        </button>
      </div>
      {mutation.isSuccess && <p role="status">Membership saved.</p>}
    </form>
  );
}
