// Board shortcuts: pinned boards in the top bar — pin, open, ⌘1–9, reorder, unpin, trash, restore.
import { OUT, dragTool, runSuite } from './harness.mjs';

const failed = await runSuite('board shortcuts', 4346, async ({ page, check }) => {
  const chips = () => page.locator('.pin-chip .pin-name').allTextContents();
  const current = () => page.locator('.crumb.current').textContent();

  // A board to pin.
  await dragTool(page, 'Доска', { x: 900, y: 600 });
  await page.waitForSelector('.tile-input');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Ролик А');
  await page.keyboard.press('Enter');
  check('nothing is pinned at the start', (await page.locator('.pin-chip').count()) === 0);

  // Pin the current board with the star in the top bar.
  await page.locator('.crumb', { hasText: 'Главная' }).click();
  await page.click('.pin-toggle');
  check('the home board can be pinned from the top bar', (await chips()).join('|') === 'Главная' && (await page.locator('.pin-toggle').getAttribute('aria-pressed')) === 'true');

  // Pin the other board from its menu.
  await page.locator('.tile', { hasText: 'Ролик А' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Закрепить на панели');
  check('a board can be pinned from its menu', (await chips()).join('|') === 'Главная|Ролик А');
  await page.screenshot({ path: `${OUT}/130-pins.png` });

  // ⌘2 goes there from anywhere; ⌘1 comes back.
  await page.keyboard.press('Control+2');
  await page.waitForSelector('.crumb.current:has-text("Ролик А")');
  check('⌘2 opens the second pinned board', (await current()).includes('Ролик А'));
  await page.keyboard.press('Control+1');
  await page.waitForSelector('.crumb.current:has-text("Главная")');
  check('⌘1 opens the first', true);
  await page.click('.pin-chip[data-pin-id] >> text=Ролик А');
  check('a click on a chip opens its board', (await current()).includes('Ролик А'));
  await page.locator('.crumb', { hasText: 'Главная' }).click();

  // Survives a reload.
  await page.waitForTimeout(200);
  await page.reload();
  await page.waitForSelector('.pin-chip');
  check('pinned boards survive a restart', (await chips()).join('|') === 'Главная|Ролик А');

  // Reorder by dragging.
  await page.locator('.pin-chip', { hasText: 'Ролик А' }).dragTo(page.locator('.pin-chip', { hasText: 'Главная' }));
  await page.waitForFunction(() => document.querySelector('.pin-chip .pin-name')?.textContent === 'Ролик А');
  check('a chip can be dragged to the front', (await chips()).join('|') === 'Ролик А|Главная');
  await page.locator('.pin-chip', { hasText: 'Главная' }).dragTo(page.locator('.pin-chip', { hasText: 'Ролик А' }));
  await page.waitForFunction(() => document.querySelector('.pin-chip .pin-name')?.textContent === 'Главная');

  // Unpin from the chip's menu.
  await page.locator('.pin-chip', { hasText: 'Ролик А' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Открепить');
  check('a chip unpins from its menu', (await chips()).join('|') === 'Главная');

  // A trashed board disappears from the bar and returns when restored.
  await page.locator('.pin-chip', { hasText: 'Главная' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Открепить');
  await page.locator('.tile', { hasText: 'Ролик А' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Закрепить на панели');
  await page.locator('.tile', { hasText: 'Ролик А' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Удалить');
  check('a trashed board leaves the bar', (await page.locator('.pin-chip').count()) === 0);
  await page.keyboard.press('Control+z');
  check('and comes back with undo', (await chips()).join('|') === 'Ролик А');

  // Many pins: the rest goes to the "⋯" menu.
  for (let i = 0; i < 6; i++) {
    await dragTool(page, 'Доска', { x: 900, y: 600 + i * 10 });
    await page.waitForSelector('.tile-input');
    await page.keyboard.press('Control+a');
    await page.keyboard.type(`Тест ${i + 1}`);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.locator('.crumb', { hasText: 'Главная' }).click();
    await page.locator('.tile', { hasText: `Тест ${i + 1}` }).click({ button: 'right' });
    await page.click('.ctxmenu >> text=Закрепить на панели');
  }
  // Seven pinned: six chips, and one in the overflow menu.
  check('the bar shows six chips and a "⋯" for the rest', (await page.locator('.pin-chip').count()) === 6 && (await page.locator('.pin-more').textContent()).includes('1'));
  await page.click('.pin-more');
  check('the rest are in the overflow menu', (await page.locator('.ctxmenu .menu-item').count()) === 1);
  await page.screenshot({ path: `${OUT}/131-pins-overflow.png` });
  await page.keyboard.press('Escape');
});

process.exit(failed ? 1 : 0);
