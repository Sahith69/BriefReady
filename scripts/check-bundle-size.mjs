import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_ASSETS = join(process.cwd(), 'dist', 'assets');

const MAX_SINGLE_JS_BYTES = 250 * 1024;
const MAX_INITIAL_JS_BYTES = 560 * 1024;
const MAX_INITIAL_JS_GZIP_BYTES = 180 * 1024;
const MAX_INITIAL_CSS_BYTES = 28 * 1024;
const MAX_INITIAL_CSS_GZIP_BYTES = 8 * 1024;
const MAX_APP_TOTAL_JS_BYTES = 620 * 1024;
const MAX_DEMO_JS_BYTES = 32 * 1024;
const MAX_DEMO_CSS_BYTES = 10 * 1024;

const LAZY_PREFIXES = [
  'BriefCardsTab-',
  'ChecklistTab-',
  'RepliesTab-',
  'ScopeBaselinePanel-',
  'EditLintWarnings-',
  'DemoShowcase-',
  'demoScenarios-',
];

const DEMO_PREFIXES = ['DemoShowcase-', 'demoScenarios-'];

const isLazy = (name) => LAZY_PREFIXES.some((p) => name.startsWith(p));
const isDemo = (name) => DEMO_PREFIXES.some((p) => name.startsWith(p));
const kb = (bytes) => `${(bytes / 1024).toFixed(2)} kB`;

const files = readdirSync(DIST_ASSETS).sort();
let initialJs = 0;
let initialJsGzip = 0;
let initialCss = 0;
let initialCssGzip = 0;
let appTotalJs = 0;
let demoJs = 0;
let demoCss = 0;
let maxJs = { name: '', bytes: 0 };
const failures = [];

console.log('Bundle size report (dist/assets):');
for (const name of files) {
  const fullPath = join(DIST_ASSETS, name);
  const bytes = statSync(fullPath).size;
  const gz = gzipSync(readFileSync(fullPath)).length;
  const tag = isDemo(name) ? 'demo' : isLazy(name) ? 'lazy' : 'init';

  if (name.endsWith('.js')) {
    if (isDemo(name)) demoJs += bytes;
    else appTotalJs += bytes;
    if (!isLazy(name)) {
      initialJs += bytes;
      initialJsGzip += gz;
    }
    if (bytes > maxJs.bytes) maxJs = { name, bytes };
    const status = bytes > MAX_SINGLE_JS_BYTES ? 'FAIL' : 'OK';
    console.log(`  [${status}] JS (${tag})  ${name.padEnd(34)} ${kb(bytes).padStart(9)}  (gz ${kb(gz)})`);
    if (bytes > MAX_SINGLE_JS_BYTES) {
      failures.push(`Chunk ${name} (${kb(bytes)}) exceeds max single JS chunk (${kb(MAX_SINGLE_JS_BYTES)}).`);
    }
  } else if (name.endsWith('.css')) {
    if (isDemo(name)) demoCss += bytes;
    else {
      initialCss += bytes;
      initialCssGzip += gz;
    }
    console.log(`  [OK]   CSS (${tag}) ${name.padEnd(34)} ${kb(bytes).padStart(9)}  (gz ${kb(gz)})`);
  }
}

console.log(
  `\nInitial: JS ${kb(initialJs)} / ${kb(MAX_INITIAL_JS_BYTES)} (gz ${kb(initialJsGzip)} / ${kb(MAX_INITIAL_JS_GZIP_BYTES)}) | CSS ${kb(initialCss)} / ${kb(MAX_INITIAL_CSS_BYTES)} (gz ${kb(initialCssGzip)} / ${kb(MAX_INITIAL_CSS_GZIP_BYTES)})`,
);
console.log(
  `App Total JS: ${kb(appTotalJs)} / ${kb(MAX_APP_TOTAL_JS_BYTES)} | Max chunk: ${maxJs.name} (${kb(maxJs.bytes)} / ${kb(MAX_SINGLE_JS_BYTES)})`,
);
console.log(
  `Lazy Demo: JS ${kb(demoJs)} / ${kb(MAX_DEMO_JS_BYTES)} | CSS ${kb(demoCss)} / ${kb(MAX_DEMO_CSS_BYTES)}`,
);

if (initialJs > MAX_INITIAL_JS_BYTES) failures.push(`Initial JS (${kb(initialJs)}) exceeds budget (${kb(MAX_INITIAL_JS_BYTES)}).`);
if (initialJsGzip > MAX_INITIAL_JS_GZIP_BYTES) failures.push(`Initial JS gzip (${kb(initialJsGzip)}) exceeds budget (${kb(MAX_INITIAL_JS_GZIP_BYTES)}).`);
if (initialCss > MAX_INITIAL_CSS_BYTES) failures.push(`Initial CSS (${kb(initialCss)}) exceeds budget (${kb(MAX_INITIAL_CSS_BYTES)}).`);
if (initialCssGzip > MAX_INITIAL_CSS_GZIP_BYTES) failures.push(`Initial CSS gzip (${kb(initialCssGzip)}) exceeds budget (${kb(MAX_INITIAL_CSS_GZIP_BYTES)}).`);
if (appTotalJs > MAX_APP_TOTAL_JS_BYTES) failures.push(`App total JS (${kb(appTotalJs)}) exceeds budget (${kb(MAX_APP_TOTAL_JS_BYTES)}).`);
if (demoJs > MAX_DEMO_JS_BYTES) failures.push(`Lazy Demo JS (${kb(demoJs)}) exceeds budget (${kb(MAX_DEMO_JS_BYTES)}).`);
if (demoCss > MAX_DEMO_CSS_BYTES) failures.push(`Lazy Demo CSS (${kb(demoCss)}) exceeds budget (${kb(MAX_DEMO_CSS_BYTES)}).`);

if (failures.length > 0) {
  console.error('\nBundle budget failed:');
  for (const msg of failures) console.error(`  - ${msg}`);
  process.exit(1);
}

console.log('\nBundle budget passed.');
