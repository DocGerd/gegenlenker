import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { en } from '../src/i18n/en';
import { exerciseEntry, openSetup, runOptionValue, startControl, startEntry } from './menu-flow';
import { seedStorage } from './menu-seed';
import { heavyAt } from './pinned-shoot';

const COUPLE_MS = 30_000;

const uncoupleKey = (page: Page) => page.locator('.hud-legend dt').filter({ hasText: /^U$/ });

// The smallest supported landscape screen: the goal card's button has to fit there too.
test.use({ viewport: { width: 800, height: 585 } });

test('the truck couples to the parked trailer, takes the steps and uncouples by key and button, and is scored on them', async ({
  page,
}) => {
  // solo is kept for the other exercises; this one couples to the kept trailer
  await seedStorage(page, { settings: { graphics: 'low', solo: true } });
  await page.goto('./');
  const entry = exerciseEntry('coupling');
  await openSetup(page, en, entry);
  const setup = page.locator('[data-screen="setup"]');
  await expect(setup.locator('[data-menu="role"] input[value="einweiser"]')).toHaveCount(1);
  await expect(setup.locator('[data-menu="trailer"] input[value="none"]')).toHaveCount(0);
  expect(await runOptionValue(page, en, 'trailer')).not.toBe('none');
  await startControl(page, en, entry).click();

  const hitch = page.locator('[data-hud="hitch"]');
  // the coupling button names the step it takes
  const uncouple = page.locator('[data-hud="uncouple"]');
  await expect(hitch).toHaveText(en.notCoupled);
  await expect(uncouple).toHaveAccessibleName(en.uncouple);
  await expect(uncouple).toBeDisabled();
  // the short screen's key list names the key, though its compact column drops the view rows
  const keysToggle = page.locator('[data-hud="keysToggle"]');
  await keysToggle.click();
  await expect(uncoupleKey(page)).toBeVisible();
  await keysToggle.click();
  await expect(uncoupleKey(page)).toBeHidden();
  // the button shows the state: highlighted while coupled
  await expect(uncouple).not.toHaveAttribute('data-coupled');
  await expect(page.locator('.drive')).not.toHaveAttribute('data-solo');

  // Reverse onto the eye at full lever: the jaw closes, too fast for a clean coupling.
  await page.keyboard.press('2');
  for (let i = 0; i < 10; i++) await page.keyboard.press('w');
  await expect(hitch).toHaveText(en.coupled, { timeout: COUPLE_MS });
  await expect(uncouple).toHaveAttribute('data-coupled');
  // Standing coupled, it checks the pin and connects before it uncouples.
  await page.keyboard.press('Space');
  await expect(uncouple).toHaveAccessibleName(en.stepCheck);
  await expect(uncouple).toBeEnabled();
  await page.keyboard.press('u');
  await expect(uncouple).toHaveAccessibleName(en.stepConnect);
  await uncouple.click();
  await expect(uncouple).toHaveAccessibleName(en.uncouple);
  await page.keyboard.press('u');
  await expect(hitch).toHaveText(en.notCoupled);
  await expect(uncouple).toBeDisabled();
  await expect(uncouple).not.toHaveAttribute('data-coupled');

  // The jaw stands at the eye: a creep back couples again. Towed off unchecked (past a pull test's
  // travel), the steps lapse into faults, and the button uncouples.
  await page.keyboard.press('w');
  await expect(hitch).toHaveText(en.coupled);
  await page.keyboard.press('Space');
  await expect(uncouple).toHaveAccessibleName(en.stepCheck);
  await page.keyboard.press('4');
  for (let i = 0; i < 3; i++) await page.keyboard.press('w');
  await expect(uncouple).toHaveAccessibleName(en.uncouple);
  await page.keyboard.press('Space');
  await uncouple.click();
  await expect(hitch).toHaveText(en.notCoupled);

  await page.getByRole('button', { name: en.pause }).click();
  await page
    .getByRole('dialog', { name: en.paused })
    .getByRole('button', { name: en.finish })
    .click();
  await expect(page.getByRole('heading', { name: en.targetMissed })).toBeVisible();
  const speed = page.locator('.result-row').filter({ hasText: en.couplingSpeed });
  await expect(speed.locator('.result-bad')).toContainText('km/h');
  for (const fault of [en.towedUnchecked, en.towedUnconnected]) {
    const row = page.locator('.result-row').filter({ hasText: fault });
    await expect(row.locator('.result-bad')).toHaveText('1');
  }

  // Continue starts it again with the kept trailer, solo or not
  await page.getByRole('button', { name: en.menu, exact: true }).click();
  const resume = page.locator('[data-screen="title"]').getByRole('button', { name: en.continue });
  await expect(resume).toContainText(en.exerciseCoupling);
  await expect(resume).not.toContainText(en.noTrailer);

  // an exercise without a trailer to couple lists no uncouple key
  const other = exerciseEntry('straight-reverse');
  await openSetup(page, en, other);
  await startControl(page, en, other).click();
  await expect(page.locator('.hud-legend dt').filter({ hasText: /^C$/ })).toHaveCount(1);
  await expect(uncoupleKey(page)).toHaveCount(0);
});

test(
  'the Einweiser guides onto the eye: no uncouple key or button, and a run never coupled says so',
  heavyAt('low'),
  async ({ page }) => {
    await seedStorage(page, { settings: { graphics: 'low', solo: true } });
    await page.goto('./');
    await startEntry(page, en, { ...exerciseEntry('coupling'), role: 'einweiser' });
    await expect(page.locator('.drive[data-role="einweiser"]')).toBeAttached();
    await expect(page.locator('.drive')).not.toHaveAttribute('data-solo');
    await expect(page.locator('[data-hud="goalTitle"]')).toHaveText(en.guideCoupling);
    await expect(page.locator('[data-hud="hitch"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: en.uncouple })).toHaveCount(0);
    await expect(uncoupleKey(page)).toHaveCount(0);

    await page.getByRole('button', { name: en.pause }).click();
    await page
      .getByRole('dialog', { name: en.paused })
      .getByRole('button', { name: en.finish })
      .click();
    await expect(page.getByRole('heading', { name: en.targetMissed })).toBeVisible();
    await expect(
      page.locator('.result-reason').filter({ hasText: en.trailerNotCoupled }),
    ).toBeVisible();
    await expect(page.locator('.result-reason').filter({ hasText: en.trailerNotLeft })).toHaveCount(
      0,
    );
    // the walk-round steps are the driver's
    await expect(page.locator('.result-row').filter({ hasText: en.towedUnchecked })).toHaveCount(0);
  },
);

for (const id of ['coupling-offcentre', 'coupling-angled'] as const) {
  test(`${id} starts uncoupled in front of the parked trailer, driven only`, async ({ page }) => {
    await seedStorage(page, { settings: { graphics: 'low' } });
    await page.goto('./');
    const entry = exerciseEntry(id);
    await openSetup(page, en, entry);
    await expect(page.locator('[data-screen="setup"] [data-menu="role"]')).toHaveCount(0);
    await startControl(page, en, entry).click();
    await expect(page.locator('[data-hud="hitch"]')).toHaveText(en.notCoupled);
    await expect(page.getByRole('button', { name: en.uncouple })).toBeDisabled();
  });
}

// a rigid drawbar's eye is set by cranking its jockey wheel
for (const [trailerId, heightStep] of [
  ['krone-azw-18', en.stepHeight],
  ['kaeser-m42-thw', en.stepHeightRigid],
] as const) {
  test(`coupling-procedure starts with the coupling closed: the button opens it and sets the eye height (${trailerId})`, async ({
    page,
  }) => {
    await seedStorage(page, { settings: { graphics: 'low', trailerId } });
    await page.goto('./');
    const entry = exerciseEntry('coupling-procedure');
    await openSetup(page, en, entry);
    await expect(page.locator('[data-screen="setup"] [data-menu="role"]')).toHaveCount(0);
    await startControl(page, en, entry).click();
    const button = page.locator('[data-hud="uncouple"]');
    await expect(page.locator('[data-hud="hitch"]')).toHaveText(en.notCoupled);
    await expect(button).toHaveAccessibleName(en.stepOpen);
    await expect(button).toBeEnabled();
    await button.click();
    await expect(button).toHaveAccessibleName(heightStep);
    await page.keyboard.press('u');
    // ready to back on: no step until the jaw closes
    await expect(button).toHaveAccessibleName(en.uncouple);
    await expect(button).toBeDisabled();
  });
}
