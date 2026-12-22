import { useRef, useState, type ComponentPropsWithRef } from 'react';

type Props = Omit<ComponentPropsWithRef<'textarea'>, 'value' | 'onChange'> & {
  value: string;
  onText: (text: string) => void;
};

// Pinyin and other uncommitted IME text belong to the field. Keep them out
// of the workspace, answer history and draft store until the IME commits.
export function AnnotationInput({ value, onText, onCompositionStart, onCompositionEnd, ...props }: Props) {
  const composing = useRef(false);
  const [preedit, setPreedit] = useState<string>();
  return <textarea {...props} value={preedit ?? value}
    onCompositionStart={event => {
      composing.current = true;
      onCompositionStart?.(event);
    }}
    onChange={event => {
      const text = event.currentTarget.value;
      if (composing.current) setPreedit(text);
      else if (text !== value) onText(text);
    }}
    onCompositionEnd={event => {
      composing.current = false;
      setPreedit(undefined);
      const text = event.currentTarget.value;
      if (text !== value) onText(text);
      onCompositionEnd?.(event);
    }} />;
}
