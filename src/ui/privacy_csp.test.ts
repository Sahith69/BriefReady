import indexHtmlRaw from '../../index.html?raw';
import vercelConfig from '../../vercel.json';
import { describe, expect, it } from 'vitest';

const SOURCE_MODULES = import.meta.glob<string>(
  ['/src/**/*.ts', '/src/**/*.tsx', '!/src/**/*.test.*'],
  { query: '?raw', eager: true, import: 'default' },
);

describe('Zero-network privacy & CSP enforcement audit', () => {
  it('enforces connect-src none in both index.html meta CSP and vercel.json HTTP headers', () => {
    const metaMatch = indexHtmlRaw.match(
      /<meta[\s\S]*?http-equiv=["']Content-Security-Policy["'][\s\S]*?content="([^"]+)"/i,
    );
    expect(metaMatch).not.toBeNull();
    const metaCsp = metaMatch![1]!;
    expect(metaCsp).toContain("default-src 'none'");
    expect(metaCsp).toContain("connect-src 'none'");
    expect(metaCsp).toContain("object-src 'none'");
    // Browsers warn and ignore frame-ancestors when set via <meta> instead of HTTP headers
    expect(metaCsp).not.toContain('frame-ancestors');

    const flatHeaders = (vercelConfig.headers ?? []).flatMap((h) => h.headers ?? []);
    const cspHeader = flatHeaders.find((h) => h.key.toLowerCase() === 'content-security-policy');
    expect(cspHeader?.value).toContain("connect-src 'none'");
    expect(cspHeader?.value).toContain("frame-ancestors 'none'");
    expect(flatHeaders.some((h) => h.key === 'X-Frame-Options' && h.value === 'DENY')).toBe(true);
    expect(flatHeaders.some((h) => h.key === 'Referrer-Policy' && h.value === 'no-referrer')).toBe(
      true,
    );
  });

  it('contains zero outbound browser network API calls in production source files', () => {
    const entries = Object.entries(SOURCE_MODULES);
    expect(entries.length).toBeGreaterThan(20);

    const NETWORK_API_RE =
      /\b(?:fetch\s*\(|new\s+XMLHttpRequest\b|navigator\.sendBeacon\b|new\s+WebSocket\b|new\s+EventSource\b)/;

    for (const [filePath, content] of entries) {
      const match = NETWORK_API_RE.exec(content);
      expect(match, `Unexpected browser network API in ${filePath}`).toBeNull();
    }
  });
});
