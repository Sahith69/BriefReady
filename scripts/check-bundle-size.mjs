import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DIST_ASSETS = join(process.cwd(), 'dist', 'assets');
const MAX_SINGLE_JS_BYTES = 250 * 1024;
const MAX_TOTAL_JS_BYTES = 620 * 1024;
const MAX_TOTAL_CSS_BYTES = 30 * 1024;

function kb(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
}

const files = readdirSync(DIST_ASSETS).sort();
let totalJs = 0;
let totalCss = 0;
let maxJs = { name: '', bytes: 0 };
const failures = [];

console.log('Bundle size report (dist/assets):');
for (const name of files) {
  const bytes = statSync(join(DIST_ASSETS, name)).size;
  if (name.endsWith('.js')) {
    totalJs += bytes;
    if (bytes > maxJs.bytes) {
      maxJs = { name, bytes };
    }
    const status = bytes > MAX_SINGLE_JS_BYTES ? 'FAIL' : 'OK';
    console.log(`  [${status}] JS  ${name.padEnd(36)} ${kb(bytes).padStart(10)}`);
    if (bytes > MAX_SINGLE_JS_BYTES) {
      failures.push(
        `Chunk ${name} (${kb(bytes)}) exceeds max single JS chunk budget (${kb(MAX_SINGLE_JS_BYTES)}).`,
      );
    }
  } else if (name.endsWith('.css')) {
    totalCss += bytes;
    console.log(`  [OK]   CSS ${name.padEnd(36)} ${kb(bytes).padStart(10)}`);
  }
}

console.log(
  `\nTotals: JS ${kb(totalJs)} / ${kb(MAX_TOTAL_JS_BYTES)} | Max chunk ${maxJs.name} (${kb(maxJs.bytes)} / ${kb(MAX_SINGLE_JS_BYTES)}) | CSS ${kb(totalCss)} / ${kb(MAX_TOTAL_CSS_BYTES)}`,
);

if (totalJs > MAX_TOTAL_JS_BYTES) {
  failures.push(
    `Total JS (${kb(totalJs)}) exceeds budget (${kb(MAX_TOTAL_JS_BYTES)}).`,
  );
}
if (totalCss > MAX_TOTAL_CSS_BYTES) {
  failures.push(
    `Total CSS (${kb(totalCss)}) exceeds budget (${kb(MAX_TOTAL_CSS_BYTES)}).`,
  );
}

if (failures.length > 0) {
  console.error('\nBundle budget failed:');
  for (const msg of failures) {
    console.error(`  - ${msg}`);
  }
  process.exit(1);
}

console.log('\nBundle budget passed.');
