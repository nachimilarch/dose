/* Light motion layer for DOSE (no dependencies):
 *  - reveals marketing and dashboard blocks as they scroll into view;
 *  - gives cards a pointer-following glow (sets --mx / --my).
 * Content is visible without this script: elements are only hidden once JS has tagged them.
 * Everything is skipped when the visitor prefers reduced motion. */

const REVEAL = [
  '.mk-head', '.mk-band-in > div', '.mk-flow > li', '.mk-split > *', '.mk-card', '.mk-steps > li',
  '.mk-plan', '.mk-calc', '.mk-faq details', '.mk-final-in > *',
].join(',');
const GLOW = '.mk-card, .mk-flow-shot, .mk-plan, .stat, .home-card, .setup-card';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function startMotion() {
  if (typeof window === 'undefined' || reduced() || !('IntersectionObserver' in window)) return;
  document.documentElement.classList.add('motion');

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });

  const tag = (root: ParentNode) => {
    root.querySelectorAll<HTMLElement>(REVEAL).forEach((el) => {
      if (el.dataset.rv) return;
      el.dataset.rv = '1';
      // Stagger siblings a little so rows of cards ripple in.
      const i = el.parentElement ? Array.prototype.indexOf.call(el.parentElement.children, el) : 0;
      el.style.setProperty('--rv-delay', `${Math.min(i, 6) * 70}ms`);
      el.classList.add('rv');
      io.observe(el);
    });
  };
  tag(document);
  new MutationObserver((muts) => {
    for (const m of muts) m.addedNodes.forEach((n) => { if (n.nodeType === 1) tag(n as Element); });
  }).observe(document.body, { childList: true, subtree: true });

  // Pointer glow: one delegated listener, cheap CSS variables.
  if (window.matchMedia('(hover: hover)').matches) {
    document.addEventListener('pointermove', (ev) => {
      const el = (ev.target as Element | null)?.closest?.(GLOW) as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${ev.clientX - r.left}px`);
      el.style.setProperty('--my', `${ev.clientY - r.top}px`);
    }, { passive: true });
  }
}
