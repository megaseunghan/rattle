/** 기기 '동작 줄이기' 설정. 켜져 있으면 미끄러지는 움직임 없이 바로 바꾼다(홈 좌우 밀기 탭 누르기). */
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled?.().then(value => { if (alive) setReduced(value); }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener?.('reduceMotionChanged', value => setReduced(value));
    return () => { alive = false; subscription?.remove(); };
  }, []);
  return reduced;
}
