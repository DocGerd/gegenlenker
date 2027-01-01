import type { Page } from '@playwright/test';
import type { ExerciseId } from '../src/contracts/exercise';
import { en } from '../src/i18n/en';
import { expect, test } from './fixtures';
import { exerciseEntry, openSetup, startControl } from './menu-flow';
import { seedStorage } from './menu-seed';

const KRONE = 'krone-azw-18';
const OTHER = 'hueffermann-hpa-24-81-l';

// The smallest supported landscape screen: the goal card's button has to fit there too.
test.use({ viewport: { width: 800, height: 585 } });

const stepButton = (page: Page) => page.locator('[data-hud="uncouple"]');

/** Takes the step the button names, by a click or by U, and waits for the one it offers then. */
async function takeStep(page: Page, by: 'click' | 'key', then: string): Promise<void> {
  await expect(stepButton(page)).toBeEnabled();
  if (by === 'click') await stepButton(page).click();
  else await page.keyboard.press('u');
  await expect(stepButton(page)).toHaveAccessibleName(then);
}

async function start(page: Page, id: ExerciseId): Promise<void> {
  const entry = exerciseEntry(id);
  await openSetup(page, en, entry);
  const setup = page.locator('[data-screen="setup"]');
  await expect(setup.locator('[data-menu="role"]')).toHaveCount(0);
  const trailers = setup.locator('[data-menu="trailer"] input');
  await expect(trailers).toHaveCount(1);
  await expect(trailers).toHaveValue(KRONE);
  await expect(trailers).toBeChecked();
  await startControl(page, en, entry).click();
  await expect(page.locator('.hud-legend dt').filter({ hasText: /^U$/ })).toHaveCount(1);
}

/** A step at a standstill is progress the run clock never sees: the restart asks. */
async function expectRestartAsks(page: Page): Promise<void> {
  await page.getByRole('button', { name: en.restart }).click();
  const ask = page.getByRole('dialog', { name: en.restartAsk });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: en.continue }).click();
  await expect(ask).toBeHidden();
}

/** Finishes the run short of its target, then replays it to its end. */
async function finishAndReplay(page: Page, title: string, reason: string): Promise<void> {
  await page.getByRole('button', { name: en.pause }).click();
  await page
    .getByRole('dialog', { name: en.paused })
    .getByRole('button', { name: en.finish })
    .click();
  await expect(page.getByRole('heading', { name: en.targetMissed })).toBeVisible();
  await expect(page.locator('.result-reason').filter({ hasText: reason })).toBeVisible();
  await page.getByRole('button', { name: en.replay }).click();
  await expect(page.locator('.replay-title')).toHaveText(title);
  const scrubber = page.getByRole('slider', { name: en.timeline });
  await scrubber.fill((await scrubber.getAttribute('max')) ?? '0');
  await expect(page.getByRole('button', { name: en.play })).toBeVisible();
}

test('swap-pickup runs with the Krone whatever trailer is kept: lowered by the button, it drives on and replays', async ({
  page,
}) => {
  await seedStorage(page, { settings: { graphics: 'low', trailerId: OTHER, solo: true } });
  await page.goto('./');
  await start(page, 'swap-pickup');
  await expect(page.locator('.drive')).not.toHaveAttribute('data-solo');
  await expect(stepButton(page)).toHaveAccessibleName(en.stepLower);
  // lowered, the next thing to do is to drive: no step until the stop
  await takeStep(page, 'click', en.swapKey);
  await expect(stepButton(page)).toBeDisabled();
  await expectRestartAsks(page);

  await page.keyboard.press('2');
  for (let i = 0; i < 3; i++) await page.keyboard.press('w');
  await expect(page.locator('[data-hud="speed"]')).not.toHaveText('0.0 km/h');
  await finishAndReplay(page, en.exerciseSwapPickup, en.bodyNotPickedUp);

  // Continue starts it again with the Krone; the kept choice is unchanged
  await page.getByRole('button', { name: en.back }).click();
  await page.getByRole('button', { name: en.menu, exact: true }).click();
  const resume = page.locator('[data-screen="title"]').getByRole('button', { name: en.continue });
  await expect(resume).toContainText(en.exerciseSwapPickup);
  await expect(resume).toContainText('Krone');
  const kept = await page.evaluate(
    () => JSON.parse(localStorage.getItem('gegenlenker.settings.v1') ?? '{}') as object,
  );
  expect(kept).toMatchObject({ trailerId: OTHER, solo: true });
  await resume.click();
  await expect(stepButton(page)).toHaveAccessibleName(en.stepLower);
});

test('swap-setdown sets the body down step by step, by button and by key, and replays', async ({
  page,
}) => {
  await seedStorage(page, { settings: { graphics: 'low' } });
  await page.goto('./');
  await start(page, 'swap-setdown');
  await expect(stepButton(page)).toHaveAccessibleName(en.stepRaise);
  await takeStep(page, 'click', en.stepLegsDown);
  await takeStep(page, 'key', en.stepUnlock);
  await takeStep(page, 'click', en.stepLower);
  await takeStep(page, 'key', en.swapKey);
  await expect(stepButton(page)).toBeDisabled();
  await expectRestartAsks(page);
  await finishAndReplay(page, en.exerciseSwapSetdown, en.bodyNotSetDown);
});
