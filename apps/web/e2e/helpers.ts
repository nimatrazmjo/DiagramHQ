import { expect, type Page } from '@playwright/test';

/** Runs an action from the studio header's "…" menu. */
export async function clickMoreMenuItem(page: Page, name: string | RegExp): Promise<void> {
  await page.getByTestId('more-options-btn').click();
  await page.getByTestId('more-options-menu').getByRole('button', { name }).click();
}

/** Opens the model navigator; this also switches the studio to Model view. */
export async function openModelNavigator(page: Page): Promise<void> {
  const expand = page.getByRole('button', { name: 'Expand model navigator' });
  if (await expand.isVisible()) await expand.click();
  await page.getByTestId('sidebar-model-tab').click();
}

/** Returns to Diagram view, where canvas nodes are rendered. */
export async function showDiagram(page: Page): Promise<void> {
  await page.getByTestId('view-mode-diagram').click();
  await expect(page.locator('.react-flow')).toBeVisible();
}
