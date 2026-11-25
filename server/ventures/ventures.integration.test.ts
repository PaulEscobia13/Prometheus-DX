import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Member } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { VentureDetailSchema } from '../../shared/contracts/venture';
import { ProjectsService } from '../projects/projects.service';
import { ProjectWorkflowService } from '../projects/project-workflow.service';
import { VenturesService } from './ventures.service';

describe.runIf(process.env.RUN_DATABASE_INTEGRATION === '1')('venture persistence and authorization', () => {
  const db = new PrismaService();
  const service = new VenturesService(db);
  const prefix = `venture-test-${randomUUID()}`;
  const ids: string[] = [];
  let admin: Member;
  let founder: Member;
  let outsider: Member;
  let first: string;
  let second: string;
  const settings = (name: string) => ({ name, shortLabel: 'VT', description: null, parentId: null, status: 'ACTIVE' as const });
  beforeAll(async () => {
    [admin, founder, outsider] = await Promise.all(['admin', 'founder', 'outsider'].map(role => db.member.create({ data: { fullName: role, email: `${prefix}-${role}@example.test`, status: 'ACTIVE', workspaceRole: role === 'admin' ? 'ADMINISTRATOR' : 'MEMBER' } })));
    first = (await service.save(admin, settings(`${prefix}-parent`))).id;
    ids.push(first);
    second = (await service.save(admin, { ...settings(`${prefix}-child`), parentId: first })).id;
    ids.push(second);
  });
  afterAll(async () => {
    await db.ventureAuditEvent.deleteMany({ where: { ventureId: { in: ids } } });
    await db.ventureMembership.deleteMany({ where: { ventureId: { in: ids } } });
    await db.member.deleteMany({ where: { email: { startsWith: prefix } } });
    await db.venture.updateMany({ where: { id: { in: ids } }, data: { parentId: null } });
    await db.venture.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  it('allows an authorized workspace member to have no venture', async () => {
    expect(founder.ventureId).toBeNull();
    expect(await service.list(founder)).toEqual([]);
  });
  it('preserves the complete project and outcome creation path with no venture assignment', async () => {
    const project = await new ProjectsService(db).createProject(admin, { name: prefix, description: 'Ungrouped delivery', leadMemberId: admin.id, ventureIds: [] });
    try {
      const workflow = new ProjectWorkflowService(db);
      const stage = await workflow.createStage(admin, project.id, { name: 'Delivery' });
      const outcome = await workflow.createOutcome(admin, project.id, stage.id, { title: 'Independent outcome', description: null, ventureIds: [], acceptanceCriteria: ['Delivery is verified.'], prerequisiteOutcomeIds: [], memberIds: [] });
      expect(outcome.ventures).toEqual([]);
      expect(await db.outcome.count({ where: { id: outcome.id } })).toBe(1);
    } finally {
      await db.project.delete({ where: { id: project.id } });
    }
  });

  it('stores several roles across two ventures without duplicate membership' , async () => {
    const input = { memberId: founder.id, roles: ['CEO', 'CTO'] as ('CEO' | 'CTO')[], permissions: [], founder: true, active: true };
    await Promise.all([service.membership(admin, first, input), service.membership(admin, second, input)]);
    await service.membership(admin, second, input);
    expect(await db.ventureMembership.count({ where: { memberId: founder.id, endedAt: null } })).toBe(2);
    const detail = VentureDetailSchema.parse(JSON.parse(JSON.stringify(await service.detail(founder, second))));
    expect(detail.members[0].roles).toEqual(['CEO', 'CTO']);
    await expect(service.detail(outsider, second)).rejects.toThrow('Venture not found');
  });
  it('rejects concurrent hierarchy changes that would form a cycle', async () => {
    await expect(service.save(admin, { ...settings('cycle'), parentId: second }, first)).rejects.toThrow('cycle');
    expect((await db.venture.findUniqueOrThrow({ where: { id: first } })).parentId).toBeNull();
  });
  it('rolls back unauthorized management without adding history', async () => {
    const count = await db.ventureAuditEvent.count({ where: { ventureId: second } });
    await expect(service.save(founder, settings('unauthorized'), second)).rejects.toThrow('permission');
    expect(await db.ventureAuditEvent.count({ where: { ventureId: second } })).toBe(count);
  });
  it('ends membership and preserves role history without leaving access or focus', async () => {
    await db.member.update({ where: { id: founder.id }, data: { visiworkVentureId: second } });
    await service.membership(admin, second, { memberId: founder.id, roles: ['CEO'], permissions: [], founder: true, active: false });
    await expect(service.detail(founder, second)).rejects.toThrow('Venture not found');
    const ended = await db.ventureMembership.findUniqueOrThrow({ where: { ventureId_memberId: { ventureId: second, memberId: founder.id } } });
    expect(ended.endedAt).not.toBeNull();
    expect((await db.member.findUniqueOrThrow({ where: { id: founder.id } })).visiworkVentureId).toBeNull();
    expect(await db.ventureAuditEvent.count({ where: { ventureId: second, action: 'MEMBERSHIP_ENDED' } })).toBe(1);
  });
  it('enforces database role constraints and blocks direct browser-role access', async () => {
    await expect(db.ventureMembership.update({ where: { ventureId_memberId: { ventureId: first, memberId: founder.id } }, data: { roles: ['INVENTED'] } })).rejects.toThrow();
    const [privileges] = await db.$queryRaw<{ allowed: boolean }[]>`SELECT has_table_privilege('authenticated', 'public.venture_memberships', 'SELECT') AS allowed`;
    expect(privileges.allowed).toBe(false);
  });
  it('limits custom roles to their venture and audits creation', async () => {
    const role = 'Design Lead';
    const input = { memberId: founder.id, roles: ['CEO', role], permissions: [], founder: true, active: true };
    await expect(service.createRole(founder, first, role)).rejects.toThrow('permission');
    await service.createRole(admin, first, role);
    await expect(service.createRole(admin, first, 'design lead')).rejects.toThrow('already exists');
    await expect(service.membership(admin, second, input)).rejects.toThrow('defined for this venture');
    await service.membership(admin, first, input);
    const detail = await service.detail(founder, first);
    expect(detail.availableRoles).toContain(role);
    expect(detail.members.find((member) => member.memberId === founder.id)?.roles).toEqual(input.roles);
    expect(await db.ventureAuditEvent.count({ where: { ventureId: first, action: 'ROLE_CREATED' } })).toBe(1);
    await expect(service.updateRole(admin, first, role, null)).rejects.toThrow('used by');
    await expect(service.updateRole(admin, first, 'CEO', null)).rejects.toThrow('Custom venture role not found');
    await service.createRole(admin, first, 'Producer');
    await service.updateRole(admin, first, 'Producer', 'Project Producer');
    expect((await service.detail(admin, first)).availableRoles).toContain('Project Producer');
    await service.updateRole(admin, first, 'Project Producer', null);
    expect((await service.detail(admin, first)).availableRoles).not.toContain('Project Producer');
    expect(await db.ventureAuditEvent.count({ where: { ventureId: first, action: 'ROLE_DELETED' } })).toBe(1);
  });
  it('persists audited policy changes and restricts financial settings', async () => {
      await service.membership(admin, first, {
        memberId: founder.id,
        founder: true,
        roles: ['CEO'],
        permissions: ['venture.manage'],
        active: true,
      });
      try {
        await service.savePolicy(admin, first, {
          section: 'finance',
          policy: 'Quarterly internal audit.',
        });
        await service.savePolicy(admin, first, {
          section: 'contribution',
          policy: 'Verify hours monthly.',
        });
        await expect(
          service.savePolicy(founder, first, {
            section: 'finance',
            policy: 'Unauthorized change.',
          }),
        ).rejects.toThrow('permission');
        const adminView = VentureDetailSchema.parse(
          JSON.parse(JSON.stringify(await service.detail(admin, first))),
        );
        const founderView = VentureDetailSchema.parse(
          JSON.parse(JSON.stringify(await service.detail(founder, first))),
        );
        expect(adminView.policies.finance).toBe('Quarterly internal audit.');
        expect(founderView.policies.finance).toBeUndefined();
        expect(founderView.venture.canManage).toBe(false);
        expect(founderView.venture.canManageMembers).toBe(false);
        expect(founderView.policies.contribution).toBe('Verify hours monthly.');
        expect(
          adminView.history.filter(
            (event) => event.action === 'VENTURE_POLICY_UPDATED',
          ),
        ).toHaveLength(2);
      } finally {
        await service.membership(admin, first, {
          memberId: founder.id,
          founder: false,
          roles: [],
          permissions: [],
          active: false,
        });
      }
    });
});
