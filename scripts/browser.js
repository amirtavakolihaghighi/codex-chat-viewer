'use strict';
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { once } = require('node:events');
const assert = require('node:assert/strict');

(async () => {
  const server = spawn(process.execPath, ['server/main.js', '--demo'], {
    env: { ...process.env, PORT: '0', NO_OPEN: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let browser;
  try {
    const origin = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
    const executablePath = [
      process.env.CHROME,
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      '/usr/bin/chromium',
      '/usr/bin/google-chrome',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ].find((x) => x && fs.existsSync(x));
    browser = await chromium.launch({ executablePath });
    const p = await browser.newPage({ viewport: { width: 1420, height: 910 } }),
      errors = [];
    p.setDefaultTimeout(15000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    const click = async (selector) => p.locator(selector).first().click();
    const action = (a) => click('[data-a="' + a + '"]');
    const wait = (s) => p.waitForSelector(s);
    const shot = async (n) => {
      if (process.env.SCREENSHOTS) await p.screenshot({ path: '.local/' + n + '.png' });
    };
    await p.goto(origin);
    await wait('.row .title');
    await shot('library');
    await click('.row .tail .ib');
    await wait('.row .tail .on');
    await click('.row .title');
    await wait('.msg.answer');
    await shot('reader');
    await click('.msg.user [data-a^="mark:"]');
    await wait('.msg.user .on');
    await click('#only');
    assert.equal(await p.locator('details.step').count(), 0);
    await click('#only');
    await action('expand');
    await wait('details.group[open]');
    await action('chatTab:Family');
    await wait('.row');
    assert.equal(await p.locator('.row').count(), 2);
    await action('chatTab:Chat');
    await action('edit');
    await p.fill('#title', 'New display title');
    await action('saveedit');
    await p.getByRole('heading', { name: 'New display title' }).waitFor();
    await action('actions');
    await action('mapone');
    await action('previewmap');
    await action('applymap');
    await p.waitForSelector('dialog', { state: 'hidden' });
    await action('export');
    const download = p.waitForEvent('download');
    await action('download:html');
    assert.match(fs.readFileSync(await (await download).path(), 'utf8'), /Verification/);
    await action('go:projects');
    await action('history');
    await action('undo');
    await p.waitForSelector('dialog', { state: 'hidden' });
    await action('go:vault');
    await action('backup');
    await wait('[data-a^="zip:"]');
    await action('verify');
    await wait('dialog[open]');
    assert.match(await p.innerText('dialog'), /0 errors/);
    await action('close');
    await action('go:bookmarks');
    await click('.rowline a');
    await wait('.target');
    await p.fill('#global', 'setup');
    await wait('#results .rowline a');
    await click('#results .rowline a');
    await wait('.target');
    await action('go:analytics');
    await wait('.stats');
    await action('theme');
    await shot('analytics');
    await action('go:home');
    await wait('.row');
    await p.setViewportSize({ width: 390, height: 844 });
    await shot('mobile');
    assert(
      await p.evaluate(
        () => document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth
      )
    );
    await click('.row .title');
    await wait('.msg');
    await shot('mobile-reader');
    assert.deepEqual(errors, []);
    console.log('Browser smoke test passed');
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
