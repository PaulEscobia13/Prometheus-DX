import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

test('phase 3 records wallets, records cash contributions and independently approves cash credits', async ({
  browser,
}) => {
  test.skip(
    !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.E2E_MEMBER_EMAIL,
    'Requires disposable authenticated local Supabase.',
  );
  expect(['127.0.0.1', 'localhost']).toContain(
    new URL(process.env.SUPABASE_URL!).hostname,
  );
  const db = new PrismaClient();
  const auth = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
  const prefix = 'Phase3 ' + randomUUID().slice(0, 8);
  const password = 'Trial!9-' + randomUUID();
  const users: string[] = [];
  const members: string[] = [];
  const ventures: string[] = [];
  const adminContext = await browser.newContext();
  const founderContext = await browser.newContext();
  const reviewerContext = await browser.newContext();
  async function login(page: Page, email: string, pass: string) {
    await page.goto('/login');
    await page.getByLabel('Company email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(pass);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/workspace$/);
  }
  try {
    for (const name of ['Prometheus', 'Parkey'])
      ventures.push(
        (
          await db.venture.create({
            data: { name: prefix + ' ' + name, shortLabel: 'P3' },
          })
        ).id,
      );
    for (const name of ['Philip', 'Paul']) {
      const email =
        prefix.replaceAll(' ', '').toLowerCase() +
        name.toLowerCase() +
        '@prometheus.test';
      const result = await auth.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (result.error) throw result.error;
      users.push(result.data.user.id);
      const member = await db.member.create({
        data: {
          email,
          fullName: prefix + ' ' + name,
          status: 'ACTIVE',
          authUserId: result.data.user.id,
        },
      });
      members.push(member.id);
      await db.ventureMembership.create({
        data: {
          ventureId: ventures[1],
          memberId: member.id,
          founder: true,
          joinedAt: new Date(Date.now() - 86400000),
        },
      });
    }
    const admin = await adminContext.newPage();
    await login(
      admin,
      process.env.E2E_MEMBER_EMAIL!,
      process.env.E2E_MEMBER_PASSWORD!,
    );
    await admin.goto(`/financials?venture=${ventures[1]}`);
    await admin
      .getByRole('button', { name: '+ Add entry', exact: true })
      .click();
    await admin.getByLabel('Amount (PHP)').fill('20000');
    await admin
      .getByLabel('Description', { exact: true })
      .fill('Opening recorded company funds');
    await admin
      .getByRole('button', { name: 'Save transaction', exact: true })
      .click();
    await expect(admin.getByRole('dialog')).toHaveCount(0);
    await expect(admin.locator('.financial-summary')).toContainText(
      '₱20,000.00',
    );
    const opening = admin
      .getByRole('row')
      .filter({ hasText: 'Opening recorded company funds' });
    await opening.getByRole('button', { name: 'Edit', exact: true }).click();
    const editDialog = admin.getByRole('dialog', { name: 'Edit wallet entry' });
    await editDialog.getByLabel('Category').fill('Opening funds');
    await editDialog.getByLabel('Payment method').selectOption('GCash');
    await editDialog
      .getByLabel('Reason for change')
      .fill('Corrected the payment method');
    await editDialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(editDialog).toHaveCount(0);
    await expect(opening).toContainText('GCash');
    const detail = opening.locator('summary', { hasText: 'Details' });
    const auditActor = opening.getByText(/^Recorded by /);
    await expect(auditActor).toBeHidden();
    await detail.press('Enter');
    await expect(auditActor).toBeVisible();
    await detail.press('Enter');
    await expect(auditActor).toBeHidden();
    const paymentFilter = admin.getByLabel('Filter by payment method');
    await paymentFilter.selectOption('Cash');
    await expect(opening).toHaveCount(0);
    await paymentFilter.selectOption('GCash');
    await expect(opening).toBeVisible();
    await paymentFilter.selectOption('All');
    await expect(
      admin.getByText('Corrected the payment method', { exact: true }),
    ).toBeVisible();
    await admin
      .getByLabel('Venture', { exact: true })
      .selectOption(ventures[0]);
    await expect(admin.locator('.financial-summary').first()).toContainText(
      '₱0.00',
    );
    const founder = await founderContext.newPage();
    const identity = await db.member.findUniqueOrThrow({
      where: { id: members[0] },
    });
    await login(founder, identity.email, password);
    await founder.goto(`/financials?venture=${ventures[1]}`);
    await founder
      .getByRole('button', { name: '+ Add entry', exact: true })
      .click();
    await founder.getByLabel('Amount (PHP)').fill('10000');
    await founder
      .getByLabel('Description', { exact: true })
      .fill('Qualifying personal funds for Parkey equipment');
    await founder
      .getByRole('button', { name: 'Save transaction', exact: true })
      .click();
    await expect(founder.getByRole('dialog')).toHaveCount(0);
    await expect(
      founder
        .getByRole('row')
        .filter({ hasText: 'Qualifying personal funds for Parkey equipment' }),
    ).toContainText('pending');
    await expect(founder.locator('.financial-summary')).toContainText(
      '₱20,000.00',
    );
    const reviewer = await reviewerContext.newPage();
    const reviewerIdentity = await db.member.findUniqueOrThrow({
      where: { id: members[1] },
    });
    await login(reviewer, reviewerIdentity.email, password);
    await reviewer.goto(`/financials?venture=${ventures[1]}`);
    await reviewer
      .getByRole('button', { name: 'Review claim', exact: true })
      .click();
    await reviewer
      .getByLabel('Review notes')
      .fill('Verified original receipt and unreimbursed personal payment.');
    await reviewer
      .getByRole('button', { name: 'Save decision', exact: true })
      .click();
    await expect(reviewer.getByRole('dialog')).toHaveCount(0);
    await expect(reviewer.locator('[data-cash-credits]')).toContainText(
      '40000.00',
    );
    await founder.reload();
    await expect(founder.locator('[data-cash-credits]')).toHaveText('40000.00');
    await expect(founder.locator('.financial-summary')).toContainText(
      '₱20,000.00',
    );
    const record = await db.financialTransaction.findFirstOrThrow({
      where: { ventureId: ventures[1], kind: 'PERSONAL_EXPENSE' },
    });
    expect(
      await db.cashContribution.count({ where: { transactionId: record.id } }),
    ).toBe(1);
    await founder.setViewportSize({ width: 390, height: 844 });
    await founder.screenshot({
      path: 'test-results/phase3-financials-mobile.png',
      fullPage: true,
    });
    expect(
      await founder.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await founder
      .getByRole('button', { name: '+ Add entry', exact: true })
      .click();
    await expect(founder.getByRole('dialog')).toBeVisible();
    const mobileDialog = founder.getByRole('dialog');
    const closeButton = mobileDialog.getByRole('button', { name: /Close/ });
    const beforeScroll = await closeButton.boundingBox();
    await mobileDialog
      .getByRole('button', { name: 'Save transaction' })
      .scrollIntoViewIfNeeded();
    expect((await closeButton.boundingBox())?.y).toBe(beforeScroll?.y);
    await founder.screenshot({
      path: 'test-results/phase3-financial-modal-mobile.png',
    });
    await founder.keyboard.press('Escape');
    await admin.goto(`/financials?venture=${ventures[1]}`);
    await admin
      .getByRole('button', { name: '+ Add entry', exact: true })
      .click();
    await admin.getByText('More entry types', { exact: true }).click();
    await admin.getByRole('button', { name: 'Full reimbursement' }).click();
    await admin
      .getByLabel('Personal expense to reimburse', { exact: true })
      .selectOption(record.id);
    await admin
      .getByLabel('Description', { exact: true })
      .fill('Full reimbursement of approved personal spending');
    await admin
      .getByRole('button', { name: 'Save transaction', exact: true })
      .click();
    await expect(admin.getByRole('dialog')).toHaveCount(0);
    await expect(admin.locator('.financial-summary')).toContainText(
      '₱10,000.00',
    );
    await expect(admin.locator('[data-cash-credits]')).toHaveText('0.00');
    await admin.screenshot({
      path: 'test-results/phase3-financials-desktop.png',
      fullPage: true,
    });
  } finally {
    await Promise.all([
      adminContext.close(),
      founderContext.close(),
      reviewerContext.close(),
    ]);
    const files = await db.financialEvidence.findMany({
      where: { ventureId: { in: ventures } },
    });
    if (files.length)
      await auth.storage
        .from('financial-receipts')
        .remove(files.map((f) => f.path));
    await db.notification.deleteMany({
      where: { recipientMemberId: { in: members } },
    });
    await db.cashContribution.deleteMany({
      where: { ventureId: { in: ventures } },
    });
    await db.cashClaim.deleteMany({ where: { ventureId: { in: ventures } } });
    await db.financialTransaction.deleteMany({
      where: { ventureId: { in: ventures } },
    });
    await db.financialEvidence.deleteMany({
      where: { ventureId: { in: ventures } },
    });
    await db.ventureAuditEvent.deleteMany({
      where: { ventureId: { in: ventures } },
    });
    await db.ventureMembership.deleteMany({
      where: { ventureId: { in: ventures } },
    });
    await db.member.deleteMany({ where: { id: { in: members } } });
    await db.venture.deleteMany({ where: { id: { in: ventures } } });
    for (const id of users) await auth.auth.admin.deleteUser(id);
    await db.$disconnect();
  }
});
