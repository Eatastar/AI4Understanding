import { useLayoutEffect, type RefObject } from 'react';

// Only promote an inline formula if one of KaTeX's nonbreaking spans is
// wider than the line. The LaTeX and MathML stay in their original nodes.
export function useInlineMathOverflow(ref: RefObject<HTMLElement | null>, selector: string, popupId?: number) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let lastWidth = 0;
    const measure = () => {
      for (const formula of root.querySelectorAll<HTMLElement>(selector)) {
        if (formula.closest('.katex-display')) continue;
        const block = formula.closest<HTMLElement>('p, li, h1, h2, h3, h4, h5, h6, th, td, .annotation-markdown, .wiki-prose');
        if (!block?.clientWidth) continue;
        const style = getComputedStyle(block);
        const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const width = block.clientWidth - padding;
        const oversized = [...formula.querySelectorAll<HTMLElement>('.katex-html > .base')].some(base =>
          Math.max(base.scrollWidth, base.getBoundingClientRect().width) > width + 1);
        formula.toggleAttribute('data-inline-math-overflow', oversized);
      }
    };
    const resize = new ResizeObserver(([entry]) => {
      if (root.hasAttribute('data-math-layout-ready') && lastWidth === entry.contentRect.width) return;
      lastWidth = entry.contentRect.width;
      measure();
    });
    const mutations = new MutationObserver(records => {
      // A text composition changes characters, not the widths of math atoms.
      if (root.hasAttribute('data-math-layout-ready') && !records.some(record => Array.from(record.addedNodes).some(node =>
        node instanceof Element && (node.matches('[data-latex]') || node.querySelector('[data-latex]'))
      ))) return;
      measure();
    });
    resize.observe(root);
    mutations.observe(root, { subtree: true, childList: true, characterData: true });
    root.addEventListener('toggle', measure, true);
    root.ownerDocument.fonts.addEventListener('loadingdone', measure);
    measure();
    return () => {
      resize.disconnect();
      mutations.disconnect();
      root.removeEventListener('toggle', measure, true);
      root.ownerDocument.fonts.removeEventListener('loadingdone', measure);
    };
  }, [ref, selector, popupId]);
}
