import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

test('phase 2 configures GHRR and automatically verifies a completed venture shift', async ({
  browser,
}) => {
  test.skip(
    !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.E2E_MEMBER_EMAIL,
    'Requires isolated local Supabase.',
  );
  expect(['127.0.0.1', 'localhost']).toContain(
    new URL(process.env.SUPABASE_URL!).hostname,
  );
  const db = new PrismaClient();
  const auth = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
  const prefix = 'Phase2 ' + randomUUID().slice(0, 8);
  const password = 'Trial!9-' + randomUUID();
  const identities: string[] = [];
  const memberIds: string[] = [];
  let ventureId = '';
  async function login(page: Page, email: string, pass: string) {
    await page.goto('/login');
    await page.getByLabel('Company email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(pass);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/workspace$/);
  }
  const adminContext = await browser.newContext();
  const workerContext = await browser.newContext();
  const reviewerContext = await browser.newContext();
  try {
    ventureId = (
      await db.venture.create({ data: { name: prefix, shortLabel: 'P2' } })
    ).id;
    for (const name of ['Worker', 'Reviewer']) {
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
      identities.push(result.data.user.id);
      const member = await db.member.create({
        data: {
          email,
          fullName: prefix + ' ' + name,
          status: 'ACTIVE',
          authUserId: result.data.user.id,
        },
      });
      memberIds.push(member.id);
      await db.ventureMembership.create({
        data: {
          ventureId,
          memberId: member.id,
          founder: true,
          roles: name === 'Worker' ? ['CTO'] : [],
          permissions: [],
          joinedAt: new Date(Date.now() - 30 * 86400000),
        },
      });
    }
    await db.memberSchedule.create({
      data: {
        memberId: memberIds[0],
        targetWeeklyMinutes: 1500,
        blocks: {
          create: [
            {
              weekday: 'MONDAY',
              ventureId,
              roleName: 'CTO',
              startTime: new Date('1970-01-01T00:00Z'),
              endTime: new Date('1970-01-01T00:00Z'),
            },
            {
              weekday: 'TUESDAY',
              ventureId,
              roleName: 'CTO',
              startTime: new Date('1970-01-01T09:00Z'),
              endTime: new Date('1970-01-01T10:00Z'),
            },
          ],
        },
      },
    });
    const admin = await adminContext.newPage();
    await login(
      admin,
      process.env.E2E_MEMBER_EMAIL!,
      process.env.E2E_MEMBER_PASSWORD!,
    );
    await admin.goto('/ventures/' + ventureId + '?tab=contribution');
    await admin
      .getByRole('button', { name: 'Configure CTO rate', exact: true })
      .click();
    await admin.getByLabel('Monthly market compensation (PHP)').fill('65000');
    await expect(
      admin.getByText('GHRR: 1,200 credits/hour', { exact: true }),
    ).toBeVisible();
    await admin.getByRole('button', { name: 'Save GHRR rate' }).click();
    await expect(
      admin
        .getByRole('status', { name: '' })
        .filter({ hasText: 'GHRR rate saved.' }),
    ).toBeVisible();

    await admin.reload();
    await expect(
      admin.getByRole('heading', { name: 'Rate history' }),
    ).toBeVisible();
    await expect(
      admin.locator('article').filter({ hasText: prefix + ' Worker' }),
    ).toContainText('1,200');
    await db.ghrrRate.updateMany({
      where: { ventureId },
      data: { effectiveFrom: new Date(Date.now() - 2 * 86400000) },
    });
    const worker = await workerContext.newPage();
    const workerIdentity = await db.member.findUniqueOrThrow({
      where: { id: memberIds[0] },
    });
    const reviewerIdentity = await db.member.findUniqueOrThrow({
      where: { id: memberIds[1] },
    });
    await login(worker, workerIdentity.email, password);
    await worker
      .getByRole('button', { name: 'Time In', exact: true })
      .click({ force: true });
    await expect(
      worker.getByRole('dialog', { name: 'Where are you working today?' }),
    ).toBeVisible();
    await worker.locator(`[data-venture-id="${ventureId}"]`).click();
    await expect(
      worker.getByRole('dialog', { name: 'Where are you working today?' }),
    ).toHaveCount(0);
    const session = await db.workSession.findFirstOrThrow({
      where: { memberId: memberIds[0], timeOut: null },
    });
    await db.workSession.update({
      where: { id: session.id },
      data: { timeIn: new Date(Date.now() - 12 * 3600000) },
    });
    await worker.reload();
    await worker
      .getByRole('button', { name: 'Time Out', exact: true })
      .click({ force: true });
    await worker
      .getByLabel('Work summary')
      .fill('Implemented and verified the scheduled delivery tasks.');
    await worker
      .getByRole('button', { name: 'Submit summary & Time Out' })
      .click();
    await expect(
      worker.getByRole('dialog', { name: 'Complete your work session' }),
    ).toHaveCount(0);
    const request = await db.workVerification.findFirstOrThrow({
      where: { sessionId: session.id },
    });
    expect(request.status).toBe('PENDING');

    const reviewer = await reviewerContext.newPage();
    await login(reviewer, reviewerIdentity.email, password);
    const modal = reviewer.getByRole('dialog', {
      name: 'Work session reviews',
    });
    await expect(modal).toBeVisible();
    await reviewer.getByRole('button', { name: 'Close work reviews' }).click();
    await reviewer
      .getByRole('button', { name: 'Time In', exact: true })
      .click({ force: true });
    await expect(
      reviewer.getByRole('dialog', { name: 'Where are you working today?' }),
    ).toBeVisible();
    expect(
      await db.timeContribution.count({
        where: { verificationId: request.id },
      }),
    ).toBe(0);
    await reviewer.getByRole('button', { name: 'Close work reviews' }).click();
    await reviewer.getByRole('button', { name: /Work reviews/ }).click();
    await modal
      .locator('summary')
      .filter({ hasText: workerIdentity.fullName })
      .click();
    await modal.getByRole('button', { name: 'Approve work' }).click();
    await expect
      .poll(async () =>
        db.timeContribution.count({ where: { verificationId: request.id } }),
      )
      .toBe(1);
    const credit = await db.timeContribution.findUniqueOrThrow({
      where: { verificationId: request.id },
    });
    expect(Number(credit.credits)).toBeCloseTo(
      (request.seconds / 3600) * 1200,
      6,
    );
    await admin.goto('/ventures/' + ventureId);
    const workerCredits = admin
      .getByRole('row')
      .filter({ hasText: workerIdentity.fullName });
    await expect(workerCredits.getByRole('cell')).toHaveText(
      Number(credit.credits).toLocaleString('en-PH', {
        maximumFractionDigits: 8,
      }),
    );
    await expect(
      modal.getByText('No coworker shifts awaiting your review.'),
    ).toBeVisible();
    await reviewer.getByRole('button', { name: 'Close work reviews' }).click();
    await reviewer
      .getByRole('button', { name: 'Time In', exact: true })
      .click({ force: true });
    await expect(
      reviewer.getByRole('dialog', { name: 'Where are you working today?' }),
    ).toBeVisible();
    await reviewer.getByRole('button', { name: 'Close work reviews' }).click();
    await worker
      .getByRole('button', { name: 'Work reviews', exact: true })
      .click();
    await worker
      .getByRole('dialog', { name: 'Work session reviews' })
      .locator('summary')
      .filter({ hasText: 'APPROVED' })
      .click();
    await expect(worker.getByText(/Approved credits/)).toBeVisible();
    await worker.setViewportSize({ width: 390, height: 844 });
    await expect(
      worker.getByRole('dialog', { name: 'Work session reviews' }),
    ).toBeVisible();
  } finally {
    await adminContext.close();
    await workerContext.close();
    await reviewerContext.close();
    await db.notification.deleteMany({
      where: { recipientMemberId: { in: memberIds } },
    });
    await db.timeContribution.deleteMany({ where: { ventureId } });
    await db.workVerification.deleteMany({ where: { ventureId } });
    await db.workSessionCorrection.deleteMany({
      where: { memberId: { in: memberIds } },
    });
    await db.workSession.deleteMany({ where: { memberId: { in: memberIds } } });
    await db.ghrrRate.deleteMany({ where: { ventureId } });
    await db.ventureAuditEvent.deleteMany({ where: { ventureId } });
    await db.ventureMembership.deleteMany({ where: { ventureId } });
    await db.member.deleteMany({ where: { id: { in: memberIds } } });
    if (ventureId) await db.venture.delete({ where: { id: ventureId } });
    for (const id of identities) await auth.auth.admin.deleteUser(id);
    await db.$disconnect();
  }
});
