import { useCallback, useEffect, useRef, useState } from 'react';

/** '저장했어요'처럼 잠깐 떴다 사라지는 알림 글. InlineToast와 함께 쓴다. */
export const TOAST_MS = 1600;

export function useFlashToast(duration = TOAST_MS) {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restart = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (restart.current) clearTimeout(restart.current);
  }, []);
  const show = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (restart.current) clearTimeout(restart.current);
    // 같은 글을 연달아 보여도 다시 나타나게 한 번 비운다.
    setMessage('');
    restart.current = setTimeout(() => setMessage(text), 0);
    timer.current = setTimeout(() => setMessage(''), duration);
  }, [duration]);
  return { message, show };
}
