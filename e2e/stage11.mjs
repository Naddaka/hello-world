// Interface languages: Ukrainian by default, switched in the top bar to English and back to Russian.
// The choice is kept across a reload. Other suites pin Russian, so only this one checks the default.
import { runSuite } from './harness.mjs';

const failed = await runSuite('interface languages', 4345, async ({ page, check }) => {
  const select = page.locator('.lang-select');
  const search = page.locator('.search');

  const first = await select.inputValue();
  check('Ukrainian is the default language', first === 'uk', `language is ${first}`);
  const searchUk = (await search.textContent()) ?? '';
  check('the top bar shows Ukrainian text', searchUk.includes('Пошук по всіх дошках'), searchUk.trim());

  await select.selectOption('en');
  await page.waitForSelector('text=Search all boards');
  check('switching to English changes the top bar', (await select.inputValue()) === 'en');

  await page.reload();
  await page.waitForSelector('text=Search all boards');
  check('the English choice survives a reload', (await select.inputValue()) === 'en');

  await select.selectOption('ru');
  await page.waitForSelector('text=Поиск по всем доскам');
  check('switching to Russian brings Russian back', (await select.inputValue()) === 'ru');
}, { locale: null });

process.exit(failed ? 1 : 0);
