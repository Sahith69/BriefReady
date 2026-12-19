import { useEffect, useRef, useState } from 'react';
import { DEMO_IMPROVEMENTS, DEMO_SCENARIOS } from './demoScenarios.ts';
import type { DemoScenarioId } from './demoScenarios.ts';
import { FileTextIcon, MoonIcon, ShieldCheckIcon, SunIcon } from './Icons.tsx';
import './DemoShowcase.css';

interface DemoShowcaseProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onClose: () => void;
  onLoadIntoApp: (scenarioId: DemoScenarioId) => void;
}

const SCENES = [
  { id: 'hero', label: 'Intro', start: 0, end: 0.14 },
  { id: 'split', label: 'Splitter', start: 0.14, end: 0.33 },
  { id: 'linter', label: 'Brief & Linter', start: 0.33, end: 0.51 },
  { id: 'tasks', label: 'Checklist', start: 0.51, end: 0.67 },
  { id: 'conflict', label: 'Conflicts', start: 0.67, end: 0.83 },
  { id: 'baseline', label: 'Lock & Diff', start: 0.83, end: 1.0 },
] as const;

const COPY: Record<
  DemoScenarioId,
  {
    rawTitle: string;
    tsPrefix: string;
    rawBody: string;
    chips: Array<{ text: string; kind: 'ok' | 'vague' | 'safe' }>;
    deliverables: string[];
    exclusions: string[];
    lintCite: string;
    lintLabel: string;
    unconfirmed: string;
    origQuote: string;
    replyQuote: string;
    conflictTitle: string;
    creepLines: [string, string, string];
    flags: Array<{ text: string; tag: string; kind: 'warn' | 'bad' | 'info' }>;
    sealHash: string;
  }
> = {
  whatsapp: {
    rawTitle: 'Rohan · Cafe Site (WhatsApp)',
    tsPrefix: '[18/12/26, 10:12] Rohan:',
    rawBody: 'hi need a simple cafe site with photo gallery contact form and menu page — make it vibey — blog abhi nahi chahiye',
    chips: [
      { text: 'Photo gallery', kind: 'ok' },
      { text: 'Contact form', kind: 'ok' },
      { text: 'Menu page', kind: 'ok' },
      { text: '"vibey" · custom vague', kind: 'vague' },
      { text: 'Hinglish · blog deferred', kind: 'safe' },
    ],
    deliverables: ['Website', 'Menu page', 'Photo gallery', 'Contact form'],
    exclusions: ['Blog (Deferred · Phase 2)', 'No login / ordering (clarify)'],
    lintCite: '"blog abhi nahi chahiye"',
    lintLabel: 'Re-adds excluded scope',
    unconfirmed: 'Content & asset owner — To be confirmed',
    origQuote: '"blog abhi nahi chahiye"',
    replyQuote: '"Actually add a blog and push launch to 5 Mar 2027."',
    conflictTitle: 'Blog & Launch Date Conflict',
    creepLines: [
      'Also add WhatsApp chat',
      'and move launch to 15 Mar 2027.',
      'Build an in-browser CAD floorplan viewer?',
    ],
    flags: [
      { text: 'WhatsApp chat', tag: 'New scope', kind: 'bad' },
      { text: '20 Feb → 15 Mar 2027', tag: 'Date shift', kind: 'warn' },
      { text: 'CAD floorplan viewer', tag: 'Not analyzed', kind: 'info' },
    ],
    sealHash: 'v1 · b33368',
  },
  email: {
    rawTitle: 'Maya · Bakery Redesign (Email)',
    tsPrefix: 'Subject: Bakery Redesign ·',
    rawBody: 'We need a modern, snazzy site with gallery, contact form, and online ordering. No blog or live chat. ₹40k, 15 Jan 2027.',
    chips: [
      { text: 'Photo gallery', kind: 'ok' },
      { text: 'Online ordering', kind: 'ok' },
      { text: 'Contact form', kind: 'ok' },
      { text: '"snazzy" · custom vague', kind: 'vague' },
      { text: 'No blog · Excluded', kind: 'safe' },
    ],
    deliverables: ['Website', 'Photo gallery', 'Contact form', 'Online ordering'],
    exclusions: ['Blog (Excluded)', 'Live chat (Excluded)'],
    lintCite: '"We do not need a blog or live chat."',
    lintLabel: 'Re-adds excluded scope',
    unconfirmed: 'Definition of done — To be confirmed',
    origQuote: '"We do not need a blog or live chat."',
    replyQuote: '"Actually add a blog for seasonal cake stories."',
    conflictTitle: 'Blog Exclusion Conflict',
    creepLines: [
      'Also add a mobile app',
      'and shift launch to 28 Jan 2027.',
      'Integrate an MQTT oven telemetry stream.',
    ],
    flags: [
      { text: 'Mobile app', tag: 'New scope', kind: 'bad' },
      { text: '15 Jan → 28 Jan 2027', tag: 'Date shift', kind: 'warn' },
      { text: 'MQTT oven telemetry', tag: 'Not analyzed', kind: 'info' },
    ],
    sealHash: 'v1 · 9f41c2',
  },
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t: number) => {
  const c1 = 1.7;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

function windowOpacity(p: number, start: number, end: number, fade = 0.024) {
  if (p < start || p > end) return 0;
  if (start === 0) return p < end - fade ? 1 : clamp01((end - p) / fade);
  if (end >= 1) return p > start + fade ? 1 : clamp01((p - start) / fade);
  if (p < start + fade) return clamp01((p - start) / fade);
  if (p > end - fade) return clamp01((end - p) / fade);
  return 1;
}

export function DemoShowcase({
  theme,
  onToggleTheme,
  onClose,
  onLoadIntoApp,
}: DemoShowcaseProps) {
  const [scenarioId, setScenarioId] = useState<DemoScenarioId>('whatsapp');
  const [showNotes, setShowNotes] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [activeScene, setActiveScene] = useState(0);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const exitBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const aura1Ref = useRef<HTMLDivElement | null>(null);
  const aura2Ref = useRef<HTMLDivElement | null>(null);
  const sceneRefs = useRef<Array<HTMLElement | null>>([]);
  const fcRefs = useRef<Array<HTMLDivElement | null>>([]);
  const tsRef = useRef<HTMLSpanElement | null>(null);
  const chipRefs = useRef<Array<HTMLDivElement | null>>([]);
  const sheet1Ref = useRef<HTMLDivElement | null>(null);
  const sheet2Ref = useRef<HTMLDivElement | null>(null);
  const linterRef = useRef<HTMLDivElement | null>(null);
  const lintTextRef = useRef<HTMLSpanElement | null>(null);
  const lintPopRef = useRef<HTMLDivElement | null>(null);
  const sheet3Ref = useRef<HTMLDivElement | null>(null);
  const checkRefs = useRef<Array<SVGPathElement | null>>([]);
  const checkRowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const paneLeftRef = useRef<HTMLDivElement | null>(null);
  const paneRightRef = useRef<HTMLDivElement | null>(null);
  const arcRef = useRef<SVGPathElement | null>(null);
  const ledgerRef = useRef<HTMLDivElement | null>(null);
  const sealRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const laserRef = useRef<HTMLDivElement | null>(null);
  const flagRefs = useRef<Array<HTMLDivElement | null>>([]);
  const ctaRef = useRef<HTMLDivElement | null>(null);
  const playingRef = useRef(false);
  const scheduleRef = useRef<(() => void) | null>(null);

  const scenario = DEMO_SCENARIOS[scenarioId];
  const copy = COPY[scenarioId];
  const lintTargetRef = useRef(scenario.lintEditText);

  useEffect(() => {
    lintTargetRef.current = scenario.lintEditText;
    scheduleRef.current?.();
  }, [scenario.lintEditText]);

  useEffect(() => {
    playingRef.current = playing;
    if (playing) {
      scheduleRef.current?.();
    }
  }, [playing]);

  useEffect(() => {
    exitBtnRef.current?.focus();
  }, []);

  const jumpToScene = (idx: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    setPlaying(false);
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const s = SCENES[Math.max(0, Math.min(SCENES.length - 1, idx))];
    const targetP = idx === 0 ? 0 : idx === SCENES.length - 1 ? 1 : (s.start + s.end) * 0.5;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    el.scrollTo({ top: targetP * maxScroll, behavior: reduced ? 'auto' : 'smooth' });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        jumpToScene(Math.min(SCENES.length - 1, activeScene + 1));
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        jumpToScene(Math.max(0, activeScene - 1));
      } else if (e.key === 'Tab' && rootRef.current) {
        const focusables = Array.from(
          rootRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => {
          if (el.getClientRects().length === 0) return false;
          const scene = el.closest('.ds-scene');
          return !scene || scene.classList.contains('is-live');
        });
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey && (active === first || !active || !rootRef.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !active || !rootRef.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeScene, onClose]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let rafId = 0;
    let smoothP = 0;
    let lastScene = 0;
    let lastTime = performance.now();

    const paint = (p: number) => {
      if (progressRef.current) {
        progressRef.current.style.transform = `scaleX(${p.toFixed(4)})`;
      }
      if (!reduced && aura1Ref.current) {
        aura1Ref.current.style.transform = `translate3d(${(Math.sin(p * 6.2) * 18).toFixed(1)}vw, ${(Math.cos(p * 4.5) * 12).toFixed(1)}vh, 0) scale(${(0.9 + p * 0.28).toFixed(3)})`;
      }
      if (!reduced && aura2Ref.current) {
        aura2Ref.current.style.transform = `translate3d(${(Math.cos(p * 5) * -20).toFixed(1)}vw, ${(Math.sin(p * 4) * 16).toFixed(1)}vh, 0) scale(${(1.1 - p * 0.2).toFixed(3)})`;
      }

      let cur = 0;
      for (let i = 0; i < SCENES.length; i++) {
        const s = SCENES[i];
        const op = windowOpacity(p, s.start, s.end, 0.024);
        const node = sceneRefs.current[i];
        if (node) {
          node.style.opacity = op.toFixed(3);
          node.style.visibility = op > 0.01 ? 'visible' : 'hidden';
          const mid = (s.start + s.end) * 0.5;
          const dy = reduced ? 0 : (p - mid) * -75;
          node.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
          node.classList.toggle('is-live', op > 0.55);
        }
        if (p >= s.start && p <= s.end) cur = i;
      }
      if (cur !== lastScene) {
        lastScene = cur;
        setActiveScene(cur);
      }

      // Scene 0: parallax floating chat cards
      const s0 = seg(p, 0, 0.14);
      const fcOffsets = [
        [-18, -32, -8],
        [20, -28, 7],
        [-24, 30, -5],
        [24, 24, 6],
      ];
      fcRefs.current.forEach((fc, i) => {
        if (!fc) return;
        const [ox, oy, rot] = fcOffsets[i] ?? [0, 0, 0];
        if (reduced) {
          fc.style.transform = 'none';
          return;
        }
        fc.style.transform = `translate3d(${(ox * s0).toFixed(1)}px, ${(oy * s0).toFixed(1)}px, 0) rotate(${(rot * s0).toFixed(1)}deg) scale(${(1 - s0 * 0.08).toFixed(3)})`;
      });

      // Scene 1: timestamp shear + cracking chips
      const s1 = seg(p, 0.14, 0.31);
      if (sheet1Ref.current && !reduced) {
        const tilt = (1 - easeOut(seg(s1, 0, 0.45))) * 14;
        sheet1Ref.current.style.transform = `rotateX(${tilt.toFixed(2)}deg) scale(${(0.94 + easeOut(s1) * 0.06).toFixed(3)})`;
      }
      if (tsRef.current) {
        const tsT = easeOut(seg(s1, 0.12, 0.5));
        tsRef.current.style.opacity = (1 - tsT).toFixed(3);
        tsRef.current.style.transform = reduced
          ? 'none'
          : `translate3d(${(-tsT * 36).toFixed(1)}px, ${(-tsT * 18).toFixed(1)}px, 0)`;
        tsRef.current.style.filter = reduced ? 'none' : `blur(${(tsT * 4).toFixed(1)}px)`;
      }
      chipRefs.current.forEach((chip, i) => {
        if (!chip) return;
        const t = easeOutBack(seg(s1, 0.1 + i * 0.06, 0.36 + i * 0.05));
        const ct = clamp01(t);
        chip.style.opacity = ct.toFixed(3);
        chip.style.transform = reduced
          ? 'none'
          : `translate3d(0, ${((1 - t) * 24).toFixed(1)}px, 0) scale(${(0.86 + t * 0.14).toFixed(3)})`;
      });

      // Scene 2: sheet tilt + typing linter + micro-shake warning
      const s2 = seg(p, 0.33, 0.5);
      if (sheet2Ref.current && !reduced) {
        const ry = (1 - easeOut(seg(s2, 0, 0.3))) * -9;
        sheet2Ref.current.style.transform = `rotateY(${ry.toFixed(2)}deg)`;
      }
      if (linterRef.current) {
        const lt = easeOut(seg(s2, 0.08, 0.24));
        const shake = reduced
          ? 0
          : seg(s2, 0.42, 0.56) > 0 && seg(s2, 0.42, 0.56) < 1
            ? Math.sin(seg(s2, 0.42, 0.56) * Math.PI * 6) * 6
            : 0;
        linterRef.current.style.opacity = lt.toFixed(3);
        linterRef.current.style.transform = reduced
          ? 'none'
          : `translate3d(${shake.toFixed(1)}px, ${((1 - lt) * 22).toFixed(1)}px, 0)`;
      }
      if (lintTextRef.current) {
        const full = lintTargetRef.current;
        const chars = Math.round(full.length * seg(s2, 0.16, 0.42));
        lintTextRef.current.textContent = full.slice(0, chars) + (chars < full.length ? '|' : '');
      }
      if (lintPopRef.current) {
        const pt = easeOutBack(seg(s2, 0.4, 0.58));
        lintPopRef.current.style.opacity = clamp01(pt).toFixed(3);
        lintPopRef.current.style.transform = reduced
          ? 'none'
          : `translate3d(0, ${((1 - pt) * 14).toFixed(1)}px, 0) scale(${(0.92 + pt * 0.08).toFixed(3)})`;
      }

      // Scene 3: 3D tilt + staggered SVG checkmark stroke draws
      const s3 = seg(p, 0.51, 0.66);
      if (sheet3Ref.current && !reduced) {
        const rx = (1 - easeOut(seg(s3, 0, 0.28))) * 10;
        sheet3Ref.current.style.transform = `rotateX(${rx.toFixed(2)}deg)`;
      }
      checkRowRefs.current.forEach((row, i) => {
        if (!row) return;
        const rt = easeOut(seg(s3, 0.04 + i * 0.05, 0.2 + i * 0.05));
        row.style.opacity = rt.toFixed(3);
        row.style.transform = reduced ? 'none' : `translate3d(${((1 - rt) * -18).toFixed(1)}px, 0, 0)`;
      });
      checkRefs.current.forEach((path, i) => {
        if (!path) return;
        const dt = easeOut(seg(s3, 0.14 + i * 0.08, 0.28 + i * 0.08));
        path.style.strokeDashoffset = ((1 - dt) * 24).toFixed(2);
      });

      // Scene 4: split dual panes + tension arc + ledger stamp
      const s4 = seg(p, 0.67, 0.82);
      const slideIn = easeOut(seg(s4, 0.04, 0.3));
      if (paneLeftRef.current) {
        paneLeftRef.current.style.opacity = slideIn.toFixed(3);
        paneLeftRef.current.style.transform = reduced
          ? 'none'
          : `translate3d(${((1 - slideIn) * -42).toFixed(1)}px, 0, 0) rotateY(${((1 - slideIn) * 14).toFixed(2)}deg)`;
      }
      if (paneRightRef.current) {
        paneRightRef.current.style.opacity = slideIn.toFixed(3);
        paneRightRef.current.style.transform = reduced
          ? 'none'
          : `translate3d(${((1 - slideIn) * 48).toFixed(1)}px, 0, 0) rotateY(${((1 - slideIn) * -16).toFixed(2)}deg)`;
      }
      if (arcRef.current) {
        const at = easeOut(seg(s4, 0.24, 0.44));
        arcRef.current.style.strokeDashoffset = ((1 - at) * 72).toFixed(2);
      }
      if (ledgerRef.current) {
        const lg = easeOutBack(seg(s4, 0.36, 0.56));
        ledgerRef.current.style.opacity = clamp01(lg).toFixed(3);
        ledgerRef.current.style.transform = reduced
          ? 'none'
          : `translate3d(0, ${((1 - lg) * 20).toFixed(1)}px, 0) scale(${(0.95 + lg * 0.05).toFixed(3)})`;
      }

      // Scene 5: lock seal slam + shockwave + radar laser + flags + CTA
      const s5 = seg(p, 0.83, 1.0);
      if (sealRef.current) {
        const st = easeOutBack(seg(s5, 0.02, 0.2));
        sealRef.current.style.opacity = clamp01(st).toFixed(3);
        sealRef.current.style.transform = reduced
          ? 'none'
          : `scale(${(1.5 - st * 0.5).toFixed(3)})`;
      }
      if (ringRef.current && !reduced) {
        const rt = seg(s5, 0.1, 0.38);
        ringRef.current.style.opacity = rt > 0 && rt < 1 ? ((1 - rt) * 0.85).toFixed(3) : '0';
        ringRef.current.style.transform = `scale(${(0.6 + easeOut(rt) * 1.9).toFixed(3)})`;
      }
      if (laserRef.current && !reduced) {
        const lt = seg(s5, 0.18, 0.52);
        laserRef.current.style.opacity = lt > 0 && lt < 1 ? '1' : '0';
        laserRef.current.style.transform = `translate3d(0, ${(lt * 92).toFixed(1)}px, 0)`;
      }
      flagRefs.current.forEach((f, i) => {
        if (!f) return;
        const ft = easeOut(seg(s5, 0.22 + i * 0.08, 0.36 + i * 0.08));
        f.style.opacity = ft.toFixed(3);
        f.style.transform = reduced ? 'none' : `translate3d(${((1 - ft) * 18).toFixed(1)}px, 0, 0)`;
      });
      if (ctaRef.current) {
        const ct = easeOut(seg(s5, 0.44, 0.62));
        ctaRef.current.style.opacity = ct.toFixed(3);
        ctaRef.current.style.transform = reduced ? 'none' : `translate3d(0, ${((1 - ct) * 16).toFixed(1)}px, 0)`;
      }
    };

    const schedule = () => {
      if (!rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };
    scheduleRef.current = schedule;

    const tick = (now: number) => {
      rafId = 0;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      if (playingRef.current) {
        const nextTop = el.scrollTop + maxScroll * dt * 0.045;
        if (nextTop >= maxScroll) {
          el.scrollTop = maxScroll;
          playingRef.current = false;
          setPlaying(false);
        } else {
          el.scrollTop = nextTop;
        }
      }
      const targetP = clamp01(el.scrollTop / maxScroll);
      smoothP = reduced ? targetP : smoothP + (targetP - smoothP) * 0.22;
      if (playingRef.current || Math.abs(targetP - smoothP) >= 0.0004) {
        paint(smoothP);
        rafId = requestAnimationFrame(tick);
      } else {
        smoothP = targetP;
        paint(smoothP);
      }
    };

    const pauseOnUserScroll = () => {
      if (playingRef.current) setPlaying(false);
    };
    el.addEventListener('scroll', schedule, { passive: true });
    el.addEventListener('wheel', pauseOnUserScroll, { passive: true });
    el.addEventListener('touchstart', pauseOnUserScroll, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    paint(0);
    return () => {
      scheduleRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', schedule);
      el.removeEventListener('wheel', pauseOnUserScroll);
      el.removeEventListener('touchstart', pauseOnUserScroll);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className="ds-root"
      role="dialog"
      aria-modal="true"
      aria-label="BriefReady animated product walkthrough"
    >
      <header className="ds-hud">
        <div className="ds-hud-brand">
          <FileTextIcon />
          <span>BriefReady</span>
          <span className="badge-pill badge-pill-accent">Interactive Demo</span>
        </div>

        <div className="ds-hud-mid" role="group" aria-label="Demo scenario">
          {(['whatsapp', 'email'] as const).map((id) => (
            <button
              key={id}
              type="button"
              className={`ds-seg${scenarioId === id ? ' is-on' : ''}`}
              aria-pressed={scenarioId === id}
              onClick={() => setScenarioId(id)}
            >
              {id === 'whatsapp' ? 'WhatsApp' : 'Email'}
            </button>
          ))}
        </div>

        <div className="ds-hud-right">
          <button
            type="button"
            className={`btn-paper-secondary btn-sm${showNotes ? ' is-on' : ''}`}
            aria-pressed={showNotes}
            onClick={() => setShowNotes((v) => !v)}
          >
            {showNotes ? 'Hide notes' : 'Impr notes'}
          </button>
          <button
            type="button"
            className={`br-theme-switch${theme === 'dark' ? ' is-dark' : ''}`}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={onToggleTheme}
          >
            <span className="br-theme-thumb" aria-hidden="true" />
            <span className="br-theme-icon is-sun" aria-hidden="true"><SunIcon size={13} /></span>
            <span className="br-theme-icon is-moon" aria-hidden="true"><MoonIcon size={13} /></span>
          </button>
          <button ref={exitBtnRef} type="button" className="btn-paper-primary btn-sm" onClick={onClose}>
            Exit
          </button>
        </div>
      </header>

      <div ref={progressRef} className="ds-progress" aria-hidden="true" />

      <nav className="ds-dots" aria-label="Demo scenes">
        {SCENES.map((s, i) => (
          <button
            key={s.id}
            type="button"
            className={`ds-dot${activeScene === i ? ' is-on' : ''}`}
            aria-label={`Jump to ${s.label}`}
            title={s.label}
            aria-current={activeScene === i ? 'step' : undefined}
            onClick={() => jumpToScene(i)}
          />
        ))}
      </nav>

      <div className="ds-bottom">
        <button
          type="button"
          className="btn-paper-secondary btn-sm"
          style={{ minHeight: '26px', padding: '2px 10px', borderRadius: '999px' }}
          aria-pressed={playing}
          onClick={() => {
            if (!playing && activeScene === SCENES.length - 1) {
              const el = scrollerRef.current;
              if (el) el.scrollTop = 0;
              playingRef.current = true;
              setPlaying(true);
              scheduleRef.current?.();
              return;
            }
            setPlaying((p) => !p);
          }}
        >
          {playing ? '❚❚ Pause' : '▶ Auto-play'}
        </button>
        <span className="font-mono">
          {activeScene + 1}/{SCENES.length} · {SCENES[activeScene].label}
        </span>
      </div>

      <div ref={scrollerRef} className="ds-scroller">
        <div className="ds-track">
          <div className="ds-stage">
            <div ref={aura1Ref} className="ds-aura" aria-hidden="true" />
            <div ref={aura2Ref} className="ds-aura-2" aria-hidden="true" />

            {/* Scene 0: Hero */}
            <section
              ref={(el) => { sceneRefs.current[0] = el; }}
              className="ds-scene is-live"
              style={{ opacity: 1 }}
              aria-label="Intro"
            >
              <div className="ds-hero-wrap">
                <div ref={(el) => { fcRefs.current[0] = el; }} className="ds-fc ds-fc-1">
                  <b>WhatsApp · 10:12</b>
                  &ldquo;need a simple cafe site… make it vibey&rdquo;
                </div>
                <div ref={(el) => { fcRefs.current[1] = el; }} className="ds-fc ds-fc-2">
                  <b>Hinglish</b>
                  &ldquo;blog abhi nahi chahiye&rdquo;
                </div>
                <div ref={(el) => { fcRefs.current[2] = el; }} className="ds-fc ds-fc-3">
                  <b>Reply #2</b>
                  &ldquo;Actually add a blog &amp; push to 5 Mar&rdquo;
                </div>
                <div ref={(el) => { fcRefs.current[3] = el; }} className="ds-fc ds-fc-4">
                  <b>Scope Creep</b>
                  &ldquo;Also build a CAD floorplan viewer?&rdquo;
                </div>

                <span className="kn-eyebrow">Deterministic · Zero Server Calls</span>
                <h1 className="ds-h1">Messy chats in.<br />Locked scope out.</h1>
                <p className="ds-sub">
                  Scroll to watch BriefReady turn a raw {scenarioId === 'whatsapp' ? 'WhatsApp thread' : 'client email'} into an enforceable brief, audit trail, and scope-creep radar.
                </p>
                <div className="ds-cue" aria-hidden="true">↓ Scroll or press Auto-play</div>
              </div>
            </section>

            {/* Scene 1: Splitter & Hinglish */}
            <section
              ref={(el) => { sceneRefs.current[1] = el; }}
              className="ds-scene"
              aria-label="Messy-Chat Splitter"
            >
              <span className="kn-eyebrow">01 · Parse &amp; Split</span>
              <h2 className="ds-h2">Timestamps stripped. Run-ons cracked apart.</h2>
              {showNotes && (
                <span className="badge-pill badge-pill-accent" style={{ marginTop: '8px' }}>
                  {DEMO_IMPROVEMENTS.impr2.shortLabel} · {DEMO_IMPROVEMENTS.impr2.title}
                </span>
              )}
              <div ref={sheet1Ref} className="ds-sheet">
                <div className="ds-sheet-head">
                  <strong>{copy.rawTitle}</strong>
                  <span className="badge-pill badge-pill-accent">Offsets preserved</span>
                </div>
                <div className="ds-raw">
                  <span ref={tsRef} className="ds-ts">{copy.tsPrefix}</span>
                  <span>{copy.rawBody}</span>
                </div>
                <div className="ds-chips">
                  {copy.chips.map((c, i) => (
                    <div
                      key={c.text}
                      ref={(el) => { chipRefs.current[i] = el; }}
                      className={`ds-chip${c.kind === 'vague' ? ' is-vague' : c.kind === 'safe' ? ' is-safe' : ''}`}
                    >
                      {c.kind === 'safe' ? '✓ ' : c.kind === 'vague' ? '⚠ ' : ''}{c.text}
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Scene 2: Brief & Live Edit Linter */}
            <section
              ref={(el) => { sceneRefs.current[2] = el; }}
              className="ds-scene"
              aria-label="Structured Brief and Live Edit Linter"
            >
              <span className="kn-eyebrow">02 · Brief &amp; Live Linter</span>
              <h2 className="ds-h2">Every edit checked against client quotes.</h2>
              {showNotes && (
                <span className="badge-pill badge-pill-accent" style={{ marginTop: '8px' }}>
                  {DEMO_IMPROVEMENTS.impr1.shortLabel} · {DEMO_IMPROVEMENTS.impr1.title}
                </span>
              )}
              <div ref={sheet2Ref} className="ds-sheet">
                <div className="ds-cols">
                  <div>
                    <div className="kn-eyebrow" style={{ marginBottom: '6px' }}>Deliverables</div>
                    {copy.deliverables.map((d) => (
                      <div key={d} style={{ fontSize: '0.84rem', padding: '3px 0' }}><span style={{ color: 'var(--emerald-fg)' }}>✓ </span>{d}</div>
                    ))}
                  </div>
                  <div>
                    <div className="kn-eyebrow" style={{ marginBottom: '6px' }}>Not in Scope</div>
                    {copy.exclusions.map((e) => (
                      <div key={e} style={{ fontSize: '0.84rem', padding: '3px 0' }}><span style={{ color: 'var(--text-faint)' }}>— </span>{e}</div>
                    ))}
                  </div>
                </div>
                <div ref={linterRef} className="ds-linter">
                  <div className="kn-eyebrow" style={{ marginBottom: '5px' }}>Live Edit Linter</div>
                  <div className="ds-type">
                    <span ref={lintTextRef}>{scenario.lintEditText}</span>
                  </div>
                  <div ref={lintPopRef} className="ds-pop">
                    <strong>⚠ {copy.lintLabel}</strong> — Client said {copy.lintCite}. Revert, move to Builder guess, or keep with audit log.
                  </div>
                </div>
              </div>
            </section>

            {/* Scene 3: Actionable Checklist */}
            <section
              ref={(el) => { sceneRefs.current[3] = el; }}
              className="ds-scene"
              aria-label="Deliverables Checklist"
            >
              <span className="kn-eyebrow">03 · Deliverables Checklist</span>
              <h2 className="ds-h2">Only confirmed work can be checked off.</h2>
              <div ref={sheet3Ref} className="ds-sheet">
                <div className="ds-sheet-head">
                  <strong>Deliverables</strong>
                  <span className="badge-pill badge-pill-verified">Exclusions kept separate</span>
                </div>
                {copy.deliverables.map((d, i) => (
                  <div
                    key={d}
                    ref={(el) => { checkRowRefs.current[i] = el; }}
                    className="ds-check-row"
                  >
                    <span className="ds-check-box" aria-hidden="true">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path
                          ref={(el) => { checkRefs.current[i] = el; }}
                          d="M4 12.5 9.5 18 20 6"
                          strokeDasharray="24"
                          strokeDashoffset="0"
                        />
                      </svg>
                    </span>
                    <span>{d}</span>
                  </div>
                ))}
                <div className="kn-eyebrow" style={{ margin: '12px 0 4px', paddingTop: '10px', borderTop: '1px dashed var(--border-control)' }}>Locked until confirmed</div>
                <div className="ds-check-row" style={{ color: 'var(--text-faint)' }}>
                  <span className="ds-check-box" aria-hidden="true">·</span>
                  <span>{copy.unconfirmed}</span>
                </div>
              </div>
            </section>

            {/* Scene 4: Multi-Reply Conflict */}
            <section
              ref={(el) => { sceneRefs.current[4] = el; }}
              className="ds-scene"
              aria-label="Contradictory Replies and Audit Ledger"
            >
              <span className="kn-eyebrow">04 · Replies &amp; Audit Ledger</span>
              <h2 className="ds-h2">Contradictions surface side by side.</h2>
              {showNotes && (
                <span className="badge-pill badge-pill-accent" style={{ marginTop: '8px' }}>
                  {DEMO_IMPROVEMENTS.impr1.shortLabel} · Never overwrites quietly
                </span>
              )}
              <div className="ds-split">
                <div ref={paneLeftRef} className="ds-pane">
                  <span className="badge-pill badge-pill-verified">Original Request</span>
                  <div className="ds-quote">{copy.origQuote}</div>
                </div>
                <svg className="ds-arc" viewBox="0 0 56 28" aria-hidden="true">
                  <path
                    ref={arcRef}
                    d="M2 14 Q28 2 54 14"
                    fill="none"
                    stroke="var(--rose-fg)"
                    strokeWidth="2.5"
                    strokeDasharray="72"
                    strokeDashoffset="0"
                  />
                </svg>
                <div ref={paneRightRef} className="ds-pane is-new">
                  <span className="badge-pill badge-pill-danger">Reply #2 · Conflict</span>
                  <div className="ds-quote">{copy.replyQuote}</div>
                </div>
              </div>
              <div ref={ledgerRef} className="ds-stamp">
                <span><strong>{copy.conflictTitle}</strong> — kept original · client not yet informed</span>
                <span className="badge-pill badge-pill-warning">History preserved</span>
              </div>
            </section>

            {/* Scene 5: Lock v1 & Scope-Creep Radar */}
            <section
              ref={(el) => { sceneRefs.current[5] = el; }}
              className="ds-scene"
              aria-label="Locked Baseline and Scope-Creep Radar"
            >
              <span className="kn-eyebrow">05 · Baseline Lock &amp; Creep Diff</span>
              <h2 className="ds-h2">Lock v1. Catch every sneaky addition.</h2>
              {showNotes && (
                <span className="badge-pill badge-pill-accent" style={{ marginTop: '8px' }}>
                  {DEMO_IMPROVEMENTS.impr3.shortLabel} · {DEMO_IMPROVEMENTS.impr3.title}
                </span>
              )}
              <div className="ds-sheet">
                <div className="ds-sheet-head">
                  <div className="ds-seal">
                    <div ref={ringRef} className="ds-ring" aria-hidden="true" />
                    <div ref={sealRef} className="badge-pill badge-pill-verified">
                      <ShieldCheckIcon size={14} />
                      <span>Locked on device · {copy.sealHash}</span>
                    </div>
                  </div>
                  <span className="badge-pill badge-pill-warning">Not acknowledged yet</span>
                </div>

                <div className="ds-radar">
                  <div ref={laserRef} className="ds-laser" aria-hidden="true" />
                  {copy.creepLines.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>

                <div className="ds-flags">
                  {copy.flags.map((fl, i) => (
                    <div
                      key={fl.text}
                      ref={(el) => { flagRefs.current[i] = el; }}
                      className="ds-flag"
                    >
                      <strong>{fl.text}</strong>
                      <span className={`badge-pill badge-pill-${fl.kind === 'bad' ? 'danger' : fl.kind === 'warn' ? 'warning' : 'accent'}`}>{fl.tag}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div ref={ctaRef} className="ds-cta">
                <button
                  type="button"
                  className="btn-paper-primary"
                  onClick={() => onLoadIntoApp(scenarioId)}
                >
                  Load {scenario.label} into App →
                </button>
                <button
                  type="button"
                  className="btn-paper-secondary"
                  onClick={onClose}
                >
                  Open Blank App
                </button>
                <button
                  type="button"
                  className="btn-paper-secondary"
                  onClick={() => jumpToScene(0)}
                >
                  ↺ Replay
                </button>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
