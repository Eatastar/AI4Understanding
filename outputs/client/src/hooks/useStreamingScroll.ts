import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react';

export const AnnotationAnswerStarted = createContext<(() => void) | undefined>(undefined);

const strips = '.katex-display, [data-inline-math-overflow], pre, [data-streamdown="table-wrapper"] > div';

// Streamdown replaces its DOM when switching from streaming to static Markdown.
// Keep only the last panned strip until that swap, scoped to the same answer.
export function useStreamPan(ref: RefObject<HTMLElement | null>, active: boolean, id: string | number | undefined) {
  const last = useRef<{ scope: Element; strip: Element; index: number; left: number; id: typeof id } | null>(null);
  const inspecting = useRef(false);
  useLayoutEffect(() => {
    const root = ref.current;
    const saved = last.current;
    last.current = null;
    if (!root) return;
    if (!active) {
      if (!saved?.left || saved.id !== id || !root.contains(saved.scope)) return;
      // Wait for inline math measurement before restoring its scroll offset.
      const frame = requestAnimationFrame(() => {
        const next = saved.scope.querySelectorAll(strips)[saved.index];
        if (next && next !== saved.strip && next.textContent && next.textContent === saved.strip.textContent) {
          next.scrollLeft = saved.left;
        }
      });
      return () => cancelAnimationFrame(frame);
    }
    inspecting.current = false;
    const remember = ({ target }: Event) => {
      if (!(target instanceof Element) || target === root || !target.matches(strips)) return;
      if (target.scrollLeft) inspecting.current = true;
      if (last.current?.strip === target) { last.current.left = target.scrollLeft; return; }
      if (!target.scrollLeft) return;
      const scope = target.closest('[data-follow-up-id]') ?? root;
      last.current = { scope, strip: target, index: [...scope.querySelectorAll(strips)].indexOf(target), left: target.scrollLeft, id };
    };
    root.addEventListener('scroll', remember, true);
    return () => root.removeEventListener('scroll', remember, true);
  }, [ref, active, id]);
  return inspecting;
}

export function shouldFollowStream(following: boolean, previousTop: number, top: number, target: number) {
  return Math.abs(target - top) <= 4 || (following && Math.abs(previousTop - top) <= 1);
}

function targetTop(body: HTMLElement, row: HTMLElement | null) {
  const bottom = Math.max(0, body.scrollHeight - body.clientHeight);
  if (!row?.nextElementSibling?.hasAttribute('data-follow-up-id') || !body.contains(row)) return bottom;
  // Regenerating an earlier turn must not jump to a later, unrelated answer.
  return Math.min(bottom, Math.max(0, body.scrollTop + row.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom));
}

/** Follow new text until the reader scrolls up. A large delta can fill more
 * than one screen without the reader having moved at all. */
export function useStreamingScroll(ref: RefObject<HTMLDivElement | null>, active: boolean, id: string) {
  const inspecting = useStreamPan(ref, active, id);
  const following = useRef(false);
  const activeTurn = useRef<HTMLElement | null>(null);
  const onStart = useContext(AnnotationAnswerStarted);
  useLayoutEffect(() => {
    const body = ref.current;
    if (!body) return;
    if (!active) {
      if (following.current && !inspecting.current) body.scrollTop = targetTop(body, activeTurn.current);
      following.current = false;
      activeTurn.current = null;
      return;
    }
    onStart?.();
    following.current = true;
    let lastTop = body.scrollTop;
    let manual = false;
    const move = () => {
      inspecting.current = false;
      manual = body.scrollTop < targetTop(body, activeTurn.current) - .5;
      following.current = !manual;
      lastTop = body.scrollTop;
    };
    body.addEventListener('learn:scroll-answer', move);
    const track = () => {
      const top = body.scrollTop;
      // Panning can begin before the first screen of text has filled up.
      // Don't let new tokens push that strip off screen. Vertical input resumes tracking.
      if (inspecting.current && top === lastTop) { following.current = false; return; }
      inspecting.current = false;
      if (manual && top < targetTop(body, activeTurn.current) - .5) { lastTop = top; return; }
      manual = false;
      following.current = shouldFollowStream(following.current, lastTop, top, targetTop(body, activeTurn.current));
      lastTop = top;
    };
    const follow = () => {
      activeTurn.current = body.querySelector('[data-follow-up-id][data-streaming]');
      track();
      if (following.current) {
        body.scrollTop = targetTop(body, activeTurn.current);
        lastTop = body.scrollTop;
      }
    };
    body.addEventListener('scroll', track, { passive: true });
    // Markdown and math can commit after the component receives a text delta.
    const content = new MutationObserver(follow);
    content.observe(body, { childList: true, characterData: true, subtree: true });
    const size = new ResizeObserver(follow);
    size.observe(body);
    follow();
    return () => {
      body.removeEventListener('scroll', track);
      body.removeEventListener('learn:scroll-answer', move);
      content.disconnect();
      size.disconnect();
    };
  }, [ref, active, id, onStart, inspecting]);
}
