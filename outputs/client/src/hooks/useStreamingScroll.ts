import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react';

export const AnnotationAnswerStarted = createContext<(() => void) | undefined>(undefined);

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
export function useStreamingScroll(ref: RefObject<HTMLDivElement | null>, active: boolean) {
  const following = useRef(false);
  const activeTurn = useRef<HTMLElement | null>(null);
  const onStart = useContext(AnnotationAnswerStarted);
  useLayoutEffect(() => {
    const body = ref.current;
    if (!body) return;
    if (!active) {
      if (following.current) body.scrollTop = targetTop(body, activeTurn.current);
      following.current = false;
      activeTurn.current = null;
      return;
    }
    onStart?.();
    following.current = true;
    let lastTop = body.scrollTop;
    let manual = false;
    const move = () => {
      manual = body.scrollTop < targetTop(body, activeTurn.current) - .5;
      following.current = !manual;
      lastTop = body.scrollTop;
    };
    body.addEventListener('learn:scroll-answer', move);
    const track = () => {
      const top = body.scrollTop;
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
  }, [ref, active, onStart]);
}
