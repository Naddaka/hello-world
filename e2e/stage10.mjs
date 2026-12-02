// Board shortcuts: pinned boards in the top bar — star, menu pin, open, ⌘1–9, reorder, unpin, trash, restore.
// The home board is never a chip: it stays in the breadcrumbs.
import { OUT, dragTool, runSuite } from './harness.mjs';

const failed = await runSuite('board shortcuts', 4346, async ({ page, check }) => {
  const chips = () => page.locator('.pin-chip .pin-name').allTextContents();
  const current = () => page.locator('.crumb.current').textContent();
  const newBoard = async (name, x) => {
    await dragTool(page, 'Доска', { x, y: 600 });
    await page.waitForSelector('.tile-input');
    await page.keyboard.press('Control+a');
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
  };

  check('nothing is pinned at the start, and home has no star', (await page.locator('.pin-chip').count()) === 0 && (await page.locator('.pin-toggle').count()) === 0);

  // Open a board: the star appears, pin it there.
  await newBoard('Ролик А', 900);
  await page.locator('.tile', { hasText: 'Ролик А' }).dblclick();
  await page.waitForSelector('.crumb.current:has-text("Ролик А")');
  check('a board that is open shows the star', (await page.locator('.pin-toggle').count()) === 1);
  await page.click('.pin-toggle');
  check('the star pins the current board', (await chips()).join('|') === 'Ролик А' && (await page.locator('.pin-toggle').getAttribute('aria-pressed')) === 'true');
  await page.locator('.crumb', { hasText: 'Главная' }).click();
  check('home stays in the breadcrumbs', (await page.locator('.crumb', { hasText: 'Главная' }).count()) === 1);

  // Pin another from its menu.
  await newBoard('Ролик Б', 1150);
  await page.locator('.tile', { hasText: 'Ролик Б' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Закрепить на панели');
  check('a board can be pinned from its menu', (await chips()).join('|') === 'Ролик А|Ролик Б');
  await page.screenshot({ path: `${OUT}/130-pins.png` });

  // ⌘1 / ⌘2 from anywhere.
  await page.keyboard.press('Control+2');
  await page.waitForSelector('.crumb.current:has-text("Ролик Б")');
  check('⌘2 opens the second pinned board', (await current()).includes('Ролик Б'));
  await page.keyboard.press('Control+1');
  await page.waitForSelector('.crumb.current:has-text("Ролик А")');
  check('⌘1 opens the first', true);
  await page.locator('.crumb', { hasText: 'Главная' }).click();
  await page.click('.pin-chip >> text=Ролик Б');
  check('a click on a chip opens its board', (await current()).includes('Ролик Б'));
  await page.locator('.crumb', { hasText: 'Главная' }).click();

  // Survives a reload.
  await page.waitForTimeout(200);
  await page.reload();
  await page.waitForSelector('.pin-chip');
  check('pinned boards survive a restart', (await chips()).join('|') === 'Ролик А|Ролик Б');

  // Reorder by dragging.
  await page.locator('.pin-chip', { hasText: 'Ролик Б' }).dragTo(page.locator('.pin-chip', { hasText: 'Ролик А' }));
  await page.waitForFunction(() => document.querySelector('.pin-chip .pin-name')?.textContent === 'Ролик Б');
  check('a chip can be dragged to the front', (await chips()).join('|') === 'Ролик Б|Ролик А');
  await page.locator('.pin-chip', { hasText: 'Ролик А' }).dragTo(page.locator('.pin-chip', { hasText: 'Ролик Б' }));
  await page.waitForFunction(() => document.querySelector('.pin-chip .pin-name')?.textContent === 'Ролик А');

  // Unpin from the chip's menu.
  await page.locator('.pin-chip', { hasText: 'Ролик Б' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Открепить');
  check('a chip unpins from its menu', (await chips()).join('|') === 'Ролик А');

  // A trashed board leaves the bar and comes back when restored.
  await page.locator('.tile', { hasText: 'Ролик А' }).click({ button: 'right' });
  await page.click('.ctxmenu >> text=Удалить');
  check('a trashed board leaves the bar', (await page.locator('.pin-chip').count()) === 0);
  await page.keyboard.press('Control+z');
  check('and comes back with undo', (await chips()).join('|') === 'Ролик А');

  // Many pins: the rest goes to the "⋯" menu.
  for (let i = 0; i < 6; i++) {
    await newBoard(`Тест ${i + 1}`, 900 + i * 4);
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
