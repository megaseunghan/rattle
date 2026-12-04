/**
 * 홈 칸 좌우 밀기(2026-12-04 확정 시안): 손익 칸(HomeProfitSection)과 같은 방식 — 가로 ScrollView pagingEnabled.
 * 절반을 넘으면 머리 탭이 바뀌고, 탭을 누르면 미끄러져 간다(오가는 중 중간 탭으로 바뀌지 않음).
 * 미는 동안 하단 탭 페이저를 잠가 끝에서 다른 탭으로 넘어가지 않는다. '동작 줄이기'가 켜져 있으면 탭을 누를 때 바로 바뀐다.
 * 높이는 가장 긴 쪽에 맞춰 출렁이지 않는다. 보이지 않는 쪽은 화면 읽기에서 숨긴다.
 */
import { ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { TabPagerContext } from '../../contexts/TabPagerContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';

function usePagerLock() {
  const pager = useContext(TabPagerContext);
  const lock = pager?.setPagerGestureActive ?? pager?.setAlertGestureActive;
  const owner = useId();
  useEffect(() => () => lock?.(owner, false, true), [lock, owner]);
  return useMemo(() => ({ on: () => lock?.(owner, true), off: () => lock?.(owner, false, true) }), [lock, owner]);
}

export interface SwipePagesProps<T extends string> {
  pages: readonly T[];
  selected: T;
  onChange: (id: T) => void;
  renderPage: (id: T) => ReactNode;
  accessibilityLabel: string;
  testID?: string;
}

export function SwipePages<T extends string>({ pages, selected, onChange, renderPage, accessibilityLabel, testID }: SwipePagesProps<T>) {
  const ref = useRef<ScrollView>(null);
  const [width, setWidth] = useState(0);
  const lastWidth = useRef(0);
  /** 스크롤 위치가 가리키는 쪽(밀어서 바꾼 경우 다시 스크롤하지 않으려고) */
  const shown = useRef(Math.max(0, pages.indexOf(selected)));
  /** 탭을 눌러 옮기는 중인 목적지 */
  const target = useRef<number | null>(null);
  const lock = usePagerLock();
  const reduceMotion = useReducedMotion();
  const index = Math.max(0, pages.indexOf(selected));

  useEffect(() => {
    if (!width) return;
    const resized = lastWidth.current !== width;
    lastWidth.current = width;
    if (!resized && shown.current === index) return;
    shown.current = index;
    const animated = !resized && !reduceMotion;
    target.current = animated ? index : null;
    ref.current?.scrollTo({ x: index * width, animated });
  }, [index, width, reduceMotion]);

  const follow = (x: number) => {
    if (!width) return;
    const page = Math.round(x / width);
    if (page === shown.current || page < 0 || page >= pages.length) return;
    shown.current = page;
    onChange(pages[page]);
  };
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (target.current != null) {
      if (width && Math.round(event.nativeEvent.contentOffset.x / width) === target.current) target.current = null;
      return;
    }
    follow(event.nativeEvent.contentOffset.x);
  };
  // 탭으로 옮기는 중에 손으로 잡으면 그때부터는 손가락을 따른다.
  const begin = () => { target.current = null; lock.on(); };
  // 멈춘 자리로 머리 탭을 맞춘다(옮기는 중 끊겼어도 탭과 보이는 쪽이 어긋나지 않게).
  const settle = (event?: NativeSyntheticEvent<NativeScrollEvent>) => {
    target.current = null;
    lock.off();
    const x = event?.nativeEvent?.contentOffset?.x;
    if (typeof x === 'number') follow(x);
  };

  return <ScrollView ref={ref} horizontal pagingEnabled showsHorizontalScrollIndicator={false} scrollEventThrottle={16}
    keyboardShouldPersistTaps="handled" testID={testID} accessibilityLabel={accessibilityLabel}
    onLayout={event => setWidth(event.nativeEvent.layout.width)} onScroll={onScroll}
    onScrollBeginDrag={begin} onScrollEndDrag={lock.off} onMomentumScrollEnd={settle} onTouchEnd={lock.off} onTouchCancel={lock.off}>
    {pages.map((id, page) => <View key={id} style={{ width: width || undefined }}
      accessibilityElementsHidden={page !== index} importantForAccessibility={page !== index ? 'no-hide-descendants' : 'auto'}>
      {renderPage(id)}
    </View>)}
  </ScrollView>;
}
