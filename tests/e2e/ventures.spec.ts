import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';

const db = new PrismaClient();
test('administrator creates ventures, assigns multiple roles, and preserves them after refresh', async ({
  page,
}) => {
  test.skip(
    !process.env.E2E_MEMBER_EMAIL || !process.env.E2E_MEMBER_PASSWORD,
    'Requires a disposable authenticated identity.',
  );
  const actor = await db.member.findFirstOrThrow({
    where: { email: process.env.E2E_MEMBER_EMAIL },
  });
  test.skip(
    actor.workspaceRole !== 'ADMINISTRATOR',
    'Requires a workspace administrator fixture.',
  );
  const prefix = `E2E Ventures ${randomUUID().slice(0, 8)}`;
  const ids: string[] = [];
  const originalVenture = actor.ventureId;
  try {
    await page.goto('/login');
    await page.getByLabel('Company email').fill(process.env.E2E_MEMBER_EMAIL!);
    await page
      .getByLabel('Password', { exact: true })
      .fill(process.env.E2E_MEMBER_PASSWORD!);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).not.toHaveURL(/\/login$/);
    await page.getByRole('button', { name: 'Open account menu' }).click();
    await page.getByRole('menuitem', { name: 'Registry' }).click();
    await expect(
      page.getByRole('heading', { name: 'Registry', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('link', { name: 'Ventures' })
      .click();
    for (const label of ['Parent', 'Child']) {
      await page.goto('/ventures');
      const name = `${prefix} ${label}`;
      await page
        .getByRole('button', { name: 'Create venture', exact: true })
        .click();
      await page.getByLabel('Name', { exact: true }).fill(name);
      await page.getByLabel('Short label', { exact: true }).fill(label);
      if (label === 'Child')
        await page
          .getByLabel('Parent venture')
          .selectOption({ label: `${prefix} Parent` });
      await page.getByRole('button', { name: 'Review venture' }).click();
      await page.getByRole('button', { name: 'Confirm creation' }).click();
      await page.getByRole('button', { name: 'Open venture' }).click();
      ids.push((await db.venture.findFirstOrThrow({ where: { name } })).id);
      if (label === 'Child') {
        await page.getByRole('button', { name: 'Edit venture' }).click();
        await page
          .getByLabel('Description')
          .fill('Updated local test venture.');
        await page.getByRole('button', { name: 'Save venture' }).click();
        await expect(
          page.getByText('Updated local test venture.'),
        ).toBeVisible();
        await expect(
          page.getByRole('link', { name: `${prefix} Parent`, exact: true }),
        ).toBeVisible();
      }
      await page
        .getByRole('navigation', { name: 'Venture sections' })
        .getByRole('link', { name: 'Members & roles' })
        .click();
      await expect(
        page.getByRole('heading', { name: 'Venture team' }),
      ).toBeVisible();
      await expect(
        page.getByRole('combobox', { name: 'Member', exact: true }),
      ).toHaveCount(0);
      await page.getByRole('link', { name: 'Add role', exact: true }).click();
      await page.getByLabel('Role name').fill('Design Lead');
      await page
        .getByRole('button', { name: 'Save role', exact: true })
        .click();
      await expect(
        page.getByRole('heading', { name: 'Add venture role' }),
      ).toHaveCount(0);
      if (label === 'Parent') {
        await page.getByRole('link', { name: 'Add role', exact: true }).click();
        await page.getByLabel('Role name').fill('Producer');
        await page
          .getByRole('button', { name: 'Save role', exact: true })
          .click();
        await page
          .getByRole('link', { name: 'Rename Producer', exact: true })
          .click();
        await page.getByLabel('Role name').fill('Project Producer');
        await page
          .getByRole('button', { name: 'Save role', exact: true })
          .click();
        await page
          .getByRole('link', { name: 'Delete Project Producer', exact: true })
          .click();
        await page
          .getByRole('button', { name: 'Delete role', exact: true })
          .click();
        await expect(
          page
            .getByRole('list', { name: 'Custom roles' })
            .getByText('Project Producer', { exact: true }),
        ).toHaveCount(0);
      }
      await page.getByRole('link', { name: 'Add member' }).click();
      await expect(
        page.getByRole('dialog', { name: 'Add venture member' }),
      ).toBeVisible();
      await page
        .getByRole('combobox', { name: 'Member', exact: true })
        .selectOption(actor.id);
      await page.getByLabel('Founder', { exact: true }).check();
      await page.getByLabel('CEO', { exact: true }).check();
      await page.getByLabel('CTO', { exact: true }).check();
      await page.getByLabel('Design Lead', { exact: true }).check();
      await page
        .getByRole('button', { name: 'Save membership', exact: true })
        .click();
      await expect(
        page.getByText('CEO, CTO, Design Lead', { exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByText('CEO, CTO, Design Lead', { exact: true }),
      ).toBeVisible();
    }
    const tabs = page.getByRole('navigation', { name: 'Venture sections' });
    await expect(tabs.getByRole('link')).toHaveText([
      'Overview',
      'Members & roles',
      'Equity',
    ]);
    await tabs.getByRole('link', { name: 'Members & roles' }).click();
    await expect(
      page.getByRole('heading', { name: 'Dynamic GHRR' }),
    ).toBeVisible();
    await tabs.getByRole('link', { name: 'Overview' }).click();
    await expect(
      page.getByRole('heading', { name: 'Recent activity' }),
    ).toBeVisible();
    await tabs.getByRole('link', { name: 'Equity', exact: true }).click();
    await page.getByRole('link', { name: 'Set initial percentages' }).click();
    await page
      .getByLabel(`${actor.fullName} fixed (%)`, { exact: true })
      .fill('10');
    const bar = page.getByRole('group', { name: '100% allocation bar' });
    await expect(
      bar.getByText('Unallocated · 90.00%', { exact: true }),
    ).toBeVisible();
    await bar
      .getByRole('button', { name: `Edit ${actor.fullName} · 10.00%` })
      .click();
    await expect(
      page.getByLabel(`${actor.fullName} fixed (%)`, { exact: true }),
    ).toBeFocused();
    await page
      .getByLabel(`${actor.fullName} dynamic (%)`, { exact: true })
      .fill('90');
    await expect(
      page.getByText('Fixed: 10.00% · Dynamic: 90.00% · Total: 100.00%'),
    ).toBeVisible();
    await expect(
      bar.getByRole('button', { name: `Edit ${actor.fullName} · 100.00%` }),
    ).toHaveCount(1);
    const participantLegend = bar
      .getByRole('listitem')
      .filter({ hasText: actor.fullName });
    await expect(participantLegend).toHaveCount(1);
    await expect(participantLegend).toContainText('Fixed 10.00%');
    await expect(participantLegend).toContainText('Dynamic 90.00%');
    await page
      .getByLabel('Reason for proposal')
      .fill('Set the initial test allocation.');
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(page.getByText('No approved allocation yet.')).toBeVisible();
    await page.getByRole('button', { name: 'Approve proposal' }).click();
    await expect(
      page.getByRole('link', { name: 'Propose a change' }),
    ).toBeVisible();
    await page.reload();
    const allocationTable = page.getByRole('table');
    await expect(
      allocationTable.getByRole('row', { name: 'Fixed subtotal 10.00%' }),
    ).toBeVisible();
    await expect(
      allocationTable.getByRole('row', { name: 'Dynamic subtotal 90.00%' }),
    ).toBeVisible();
    await tabs.getByRole('link', { name: 'Overview' }).click();
    await expect(page.getByText(/equity allocation approved/)).toBeVisible();
    await page.getByRole('link', { name: 'Link a project' }).click();
    await expect(
      page.getByRole('heading', { name: /Project assignment/, level: 1 }),
    ).toBeVisible();
    expect(
      await db.ventureMembership.count({
        where: { ventureId: { in: ids }, memberId: actor.id, endedAt: null },
      }),
    ).toBe(2);
    expect(
      (await db.venture.findUniqueOrThrow({ where: { id: ids[1] } })).parentId,
    ).toBe(ids[0]);
    expect(
      await db.ventureAuditEvent.count({
        where: { ventureId: { in: ids }, action: 'MEMBERSHIP_SAVED' },
      }),
    ).toBe(2);
  } finally {
    const fixtures = await db.venture.findMany({
      where: { name: { startsWith: prefix } },
      select: { id: true },
    });
    const cleanupIds = fixtures.map((v) => v.id);
    await db.member.update({
      where: { id: actor.id },
      data: { ventureId: originalVenture },
    });
    await db.ventureAuditEvent.deleteMany({
      where: { ventureId: { in: cleanupIds } },
    });
    await db.ventureMembership.deleteMany({
      where: { ventureId: { in: cleanupIds } },
    });
    await db.venture.updateMany({
      where: { id: { in: cleanupIds } },
      data: { parentId: null },
    });
    await db.venture.deleteMany({ where: { id: { in: cleanupIds } } });
    await db.$disconnect();
  }
});
