import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { analyzeBriefRequest, applyClientReply } from '../engine/index.ts';
import { AppShell } from './AppShell.tsx';
import { BriefCardsTab } from './BriefCardsTab.tsx';
import { HighlightedText } from './HighlightedText.tsx';
import { RepliesTab } from './RepliesTab.tsx';
import { RequestReviewTab } from './RequestReviewTab.tsx';
import { buildHighlightSlices } from './highlight.ts';
import {
  clearSavedWorkspace,
  loadSavedWorkspace,
  saveWorkspace,
} from './storage.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('BriefReady production UI rendering, persistence, and XSS safety', () => {
  it('renders clean blank initial state with zeros and no premature Next Step question', () => {
    const html = renderToStaticMarkup(<AppShell />);
    expect(html).toContain('BriefReady');
    expect(html).toContain('Client Request');
    expect(html).toContain('Quote Highlights');
    expect(html).toContain('Try an example request');
    expect(html).not.toContain('Next Step');
    expect(html).not.toContain('Who writes the text');
    expect(html).not.toContain('Vague + Exclusion + Friday Cap');
  });

  it('uses Confirmed · Included, Confirmed + Unclear wording, Builder guess labels, and A/B/C options consistently', () => {
    const sample = "Build a modern website quickly. We don't need a blog. No later than Friday.";
    const analysis = analyzeBriefRequest(sample);

    const reviewHtml = renderToStaticMarkup(
      <RequestReviewTab
        rawText={sample}
        hasInput
        analysis={analysis}
        onChangeRawText={() => {}}
        onSelectSample={() => {}}
        onPickAmbiguousMatch={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(reviewHtml).toContain('Confirmed + Unclear wording');
    expect(reviewHtml).not.toContain('Verified · Included');

    const briefHtml = renderToStaticMarkup(
      <BriefCardsTab
        hasInput
        analysis={analysis}
        onUpdateItem={() => {}}
        onSetBuilderGuess={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(briefHtml).toContain('Confirmed · Included');
    expect(briefHtml).toContain('Confirmed · Excluded');
    expect(briefHtml).toContain('Builder guess, not confirmed');
    expect(briefHtml).not.toContain('Your Working Note');
    expect(briefHtml).not.toContain('Verified · Included');

    const repliesHtml = renderToStaticMarkup(
      <RepliesTab
        hasInput
        analysis={analysis}
        onApplyReply={() => {}}
        onResolveConflict={() => {}}
        onCopyText={() => {}}
        onSwitchTab={() => {}}
      />,
    );
    expect(repliesHtml).toContain('(A) Client provides all content');
    expect(repliesHtml).toContain('(B) Builder writes/sources content');
    expect(repliesHtml).toContain('(C) Not decided yet');
  });

  it('escapes untrusted HTML and script payloads safely inside HighlightedText', () => {
    const xss = '<script>alert(1)</script> Build a website with <img src=x onerror=alert(1)> photos.';
    const analysis = analyzeBriefRequest(xss);
    const html = renderToStaticMarkup(
      <HighlightedText text={xss} items={analysis.items} messageId="original" />,
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img ');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('builds non-overlapping highlight slices across both initial requests and replies', () => {
    const text = "Build a website. We don't need a blog.";
    const base = analyzeBriefRequest(text);
    const origSlices = buildHighlightSlices(text, base.items, 'original');
    expect(origSlices.map((s) => s.text).join('')).toBe(text);
    expect(origSlices.some((s) => s.variant === 'excluded')).toBe(true);

    const replied = applyClientReply(base, '1A, 4 pages, May 22.');
    const replyMsg = replied.messages.find((m) => m.id === 'reply-1')!;
    const replySlices = buildHighlightSlices(replyMsg.text, replied.items, 'reply-1');
    expect(replySlices.map((s) => s.text).join('')).toBe(replyMsg.text);
    expect(replySlices.some((s) => s.variant === 'confirmed')).toBe(true);
  });

  it('persists, restores, clears, and safely rejects corrupted workspace storage', () => {
    const store = createMemoryStorage();
    const rawText = 'Build a 3-page website.';
    const analysis = analyzeBriefRequest(rawText);

    saveWorkspace({ rawText, analysis }, store);
    const loaded = loadSavedWorkspace(store);
    expect(loaded?.rawText).toBe(rawText);
    expect(loaded?.analysis.items.length).toBe(analysis.items.length);

    clearSavedWorkspace(store);
    expect(loadSavedWorkspace(store)).toBeNull();

    store.setItem('briefready.workspace.v1', '{broken-json');
    expect(loadSavedWorkspace(store)).toBeNull();

    store.setItem('briefready.workspace.v1', JSON.stringify({ rawText: 123 }));
    expect(loadSavedWorkspace(store)).toBeNull();
  });
});
