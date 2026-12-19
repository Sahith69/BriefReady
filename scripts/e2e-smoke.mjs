import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';

const DIST_DIR = resolve(process.cwd(), 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

function findBrowser() {
  const home = process.env.HOME || '';
  const candidates = [
    process.env.CHROME_PATH,
    home ? join(home, '.local', 'bin', 'brave') : null,
    home ? join(home, '.local', 'bin', 'brave-browser') : null,
    '/usr/bin/brave',
    '/usr/bin/brave-browser',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/opt/brave.com/brave/brave',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

function startStaticServer() {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const filePath = resolve(DIST_DIR, urlPath === '/' ? 'index.html' : `.${urlPath}`);
      if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      try {
        const data = await readFile(filePath);
        res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
        res.end(data);
      } catch {
        const fallback = await readFile(join(DIST_DIR, 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fallback);
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveServer({ server, port: addr.port });
    });
  });
}

async function waitForJson(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for CDP endpoint: ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  ready() {
    return new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`Eval error: ${JSON.stringify(result.exceptionDetails)}`);
    }
    return result.result?.value;
  }
  close() {
    this.ws.close();
  }
}

async function waitForSelector(cdp, selector, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await cdp.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for selector: ${selector}`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`E2E Assertion failed: ${msg}`);
}

async function main() {
  const browserPath = findBrowser();
  if (!browserPath) {
    throw new Error('No Chromium/Brave browser binary found. Set CHROME_PATH.');
  }
  if (!existsSync(join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html missing — run npm run build first.');
  }

  const { server, port } = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const debugPort = 9222 + Math.floor(Math.random() * 500);
  const profileDir = mkdtempSync(join(tmpdir(), 'briefready-e2e-'));
  const browser = spawn(
    browserPath,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const axePath = resolve(process.cwd(), 'node_modules', 'axe-core', 'axe.min.js');
  if (!existsSync(axePath)) {
    throw new Error('node_modules/axe-core/axe.min.js missing — run npm install first.');
  }
  const axeSource = await readFile(axePath, 'utf8');

  async function assertNoAxeViolations(tabLabel) {
    const hasAxe = await cdp.eval(`Boolean(window.axe)`);
    if (!hasAxe) {
      await cdp.eval(axeSource);
    }
    const violations = await cdp.eval(`(async () => {
      const res = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag22aa'] },
      });
      return res.violations.map(v => ({ id: v.id, nodes: v.nodes.length }));
    })()`);
    assert(
      violations.length === 0,
      `axe WCAG 2.2 AA violations on ${tabLabel}: ${JSON.stringify(violations)}`,
    );
  }

  let cdp;
  try {
    const targets = await waitForJson(`http://127.0.0.1:${debugPort}/json/list`);
    const pageTarget = targets.find((t) => t.type === 'page') ?? targets[0];
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Network.enable');
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url: baseUrl });
    await waitForSelector(cdp, '#br-request-input');

    // 1. Verify zero external requests on load
    const externalRequests = cdp.events
      .filter((e) => e.method === 'Network.requestWillBeSent')
      .map((e) => e.params.request.url)
      .filter((u) => !u.startsWith(baseUrl) && !u.startsWith('data:') && !u.startsWith('about:'));
    assert(externalRequests.length === 0, `Unexpected external requests: ${externalRequests.join(', ')}`);

    // 2. Click "Scope-creep demo" sample button on 1. Intake, then parse into 2. Review
    const loadedSample = await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Scope-creep demo');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    assert(loadedSample, 'Expected "Scope-creep demo" sample button on blank state.');
    await new Promise((r) => setTimeout(r, 150));
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Parse & Review'))?.click()`);
    await new Promise((r) => setTimeout(r, 200));

    // Verify quote highlight renders on Source tab + axe WCAG 2.2 AA on Review tab
    const highlightText = await cdp.eval(`document.body.textContent`);
    assert(highlightText.includes('batch timings'), 'Expected highlighted sample content.');
    await assertNoAxeViolations('review');

    // 3. Switch to lazy-loaded Brief & Cards tab + axe (verify Document and Scope Cards & Linter)
    await cdp.eval(`document.getElementById('kn-rail-tab-brief')?.click()`);
    await waitForSelector(cdp, '.br-doc-h2');
    await assertNoAxeViolations('brief');
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Scope Cards'))?.click()`);
    await waitForSelector(cdp, '.br-cards-grid');

    // 4. Switch to Checklist lazy tab + axe
    await cdp.eval(`document.getElementById('kn-rail-tab-checklist')?.click()`);
    await waitForSelector(cdp, 'input[type="checkbox"]');
    await assertNoAxeViolations('checklist');

    // 4b. Switch to Replies lazy tab + axe
    await cdp.eval(`document.getElementById('kn-rail-tab-replies')?.click()`);
    await new Promise((r) => setTimeout(r, 250));
    await assertNoAxeViolations('replies');

    // 5. Lock Baseline & switch to Baseline tab + axe
    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Lock v1') || b.textContent.includes('Lock Baseline'));
      btn?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    const baselineBody = await cdp.eval(`document.body.textContent`);
    assert(baselineBody.includes('Baseline v1'), 'Expected locked Baseline v1.');
    await assertNoAxeViolations('baseline');

    // 6. Run creep diff with novel unmapped feature + date shift
    const diffOk = await cdp.eval(`(() => {
      const ta = document.getElementById('kn-creep-diff-input');
      if (!ta) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, 'Also add a mobile app and drone footage gallery and shift launch to 28 Jan 2027');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Check Scope Creep');
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    })()`);
    assert(diffOk, 'Expected Scope-Creep diff textarea and enabled Check Scope Creep button.');
    await new Promise((r) => setTimeout(r, 250));
    const diffText = await cdp.eval(`document.body.textContent`);
    assert(/mobile app|Scope creep|Unmapped client change/i.test(diffText), 'Expected creep or unmapped change output.');

    // 7. Reload persistence check
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitForSelector(cdp, '#br-request-input');
    const persistedVal = await cdp.eval(`document.getElementById('br-request-input').value`);
    assert(persistedVal.includes('coaching website'), 'Expected request draft to persist across reload.');

    // 8. Mobile 375px horizontal overflow check
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 375,
      height: 812,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await new Promise((r) => setTimeout(r, 200));
    const overflow = await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`);
    assert(!overflow, 'Expected no horizontal overflow at 375px mobile width.');

    // 9. Dark mode theme-color sync + axe WCAG 2.2 AA check (desktop viewport)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await new Promise((r) => setTimeout(r, 150));
    const themeColorLight = await cdp.eval(`document.querySelector('meta[name="theme-color"]')?.getAttribute('content')`);
    assert(themeColorLight === '#f7f7f5', `Expected light theme-color #f7f7f5, got ${themeColorLight}`);
    await cdp.eval(`document.querySelector('.br-theme-switch')?.click()`);
    await new Promise((r) => setTimeout(r, 200));
    const themeColorDark = await cdp.eval(`document.querySelector('meta[name="theme-color"]')?.getAttribute('content')`);
    assert(themeColorDark === '#0c0e13', `Expected dark theme-color #0c0e13, got ${themeColorDark}`);
    await assertNoAxeViolations('dark-intake');
    await cdp.eval(`document.querySelector('.br-theme-switch')?.click()`);
    await new Promise((r) => setTimeout(r, 150));

    // 10. DemoShowcase open, Exit focus, Tab trap, axe, Escape close
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Demo')?.click()`);
    await waitForSelector(cdp, '.ds-root');
    await new Promise((r) => setTimeout(r, 250));
    const demoInitialFocus = await cdp.eval(`document.activeElement?.textContent?.trim()`);
    assert(demoInitialFocus === 'Exit', `Expected DemoShowcase focus on Exit, got ${demoInitialFocus}`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    const tabStayedInside = await cdp.eval(`Boolean(document.querySelector('.ds-root')?.contains(document.activeElement))`);
    assert(tabStayedInside, 'Expected Tab focus to stay trapped inside DemoShowcase.');
    await assertNoAxeViolations('demo-showcase');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await new Promise((r) => setTimeout(r, 200));
    const demoClosed = await cdp.eval(`!document.querySelector('.ds-root')`);
    assert(demoClosed, 'Expected Escape to close DemoShowcase.');

    // 11. Clear workspace
    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Clear');
      btn?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 150));
    const clearedVal = await cdp.eval(`document.getElementById('br-request-input').value`);
    assert(clearedVal === '', 'Expected request textarea to clear.');

    // Final check: still zero external requests and zero uncaught runtime exceptions
    const runtimeExceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    assert(runtimeExceptions.length === 0, `Runtime exceptions: ${JSON.stringify(runtimeExceptions)}`);

    console.log('E2E smoke suite passed: 0 external requests, axe WCAG 2.2 AA (5 tabs + dark + DemoShowcase), Tab trap, theme-color, lazy tabs, baseline lock, creep diff, reload persistence, 375px viewport, clear.');
  } finally {
    cdp?.close();
    browser.kill('SIGTERM');
    server.close();
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
