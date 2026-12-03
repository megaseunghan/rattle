import { useCallback, useRef } from 'react';

type Focusable = { focus: () => void };

/**
 * 새 줄·새 폼이 생기면 그 첫 입력칸으로 커서를 옮긴다(docs/intent/키보드-입력-흐름.md).
 * - 입력칸은 `ref={register(key)}`로 이름을 붙인다.
 * - `focusNext(key)`: 그 칸이 이미 그려져 있으면 바로, 아직이면 그려지는 순간 커서를 옮긴다.
 * 시트가 닫히는 중이면 키보드가 올라오지 않으므로, 시트를 닫은 뒤(onDismiss)에 부른다.
 * 가리지 않게 스크롤하는 일은 입력칸 onFocus에서 useKeyboardScroll().focusInput이 맡는다.
 */
export function useFocusNext<K extends string = string>() {
  const inputs = useRef(new Map<K, Focusable>());
  const pending = useRef<K | null>(null);
  const callbacks = useRef(new Map<K, (input: Focusable | null) => void>());
  const register = useCallback((key: K) => {
    // 같은 key에는 같은 함수를 돌려준다. 렌더마다 새 함수면 ref가 떼였다 붙으며 다시 커서를 옮길 수 있다.
    const known = callbacks.current.get(key);
    if (known) return known;
    const attach = (input: Focusable | null) => {
      if (!input) { inputs.current.delete(key); return; }
      inputs.current.set(key, input);
      if (pending.current === key) { pending.current = null; input.focus(); }
    };
    callbacks.current.set(key, attach);
    return attach;
  }, []);
  const focusNext = useCallback((key: K) => {
    const input = inputs.current.get(key);
    if (input) { pending.current = null; input.focus(); return; }
    pending.current = key;
  }, []);
  /** 기다리던 커서 이동을 취소한다(예: 다른 창이 먼저 떠야 할 때). */
  const cancel = useCallback(() => { pending.current = null; }, []);
  return { register, focusNext, cancel };
}
