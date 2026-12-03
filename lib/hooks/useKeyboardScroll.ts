import { useCallback, useEffect, useRef } from 'react';
import { Keyboard, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView } from 'react-native';

/** 입력칸 아래와 보이는 영역 끝(하단 바 위) 사이에 남길 여유 */
const KEYBOARD_SCROLL_GAP = 16;
/** 키보드가 올라오며 화면이 줄어드는 애니메이션이 끝날 때까지 기다리는 시간 */
const KEYBOARD_SETTLE_MS = 300;

type Measurable = { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void };
const isMeasurable = (value: unknown): value is Measurable => !!value && typeof (value as Measurable).measureInWindow === 'function';

/**
 * 누른 입력칸이 키보드·하단 바에 가리면 가린 만큼만 스크롤해 올린다.
 * 키보드가 다 올라와 화면이 줄어든 뒤, 입력칸과 보이는 영역의 실제 위치를 재서 맞춘다.
 * 입력칸 onFocus에서 event.currentTarget을 넘기고, onBlur에서 blurInput을 부른다.
 * (blurInput을 빼면 이 훅을 안 쓰는 다른 칸으로 옮겨도 키보드가 다시 뜰 때 옛 칸 쪽으로 스크롤된다.)
 */
export function useKeyboardScroll() {
  const scrollRef = useRef<ScrollView>(null);
  const offset = useRef(0);
  const focused = useRef<Measurable | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reveal = useCallback((input: Measurable) => {
    const scroll = scrollRef.current?.getNativeScrollRef();
    if (!scroll) return;
    scroll.measureInWindow((_sx: number, top: number, _sw: number, height: number) => {
      input.measureInWindow((_x, y, _w, h) => {
        const overflow = y + h + KEYBOARD_SCROLL_GAP - (top + height);
        if (overflow > 0) scrollRef.current?.scrollTo({ y: offset.current + overflow, animated: true });
      });
    });
  }, []);
  const revealLater = useCallback((input: Measurable) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => reveal(input), KEYBOARD_SETTLE_MS);
  }, [reveal]);
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => { if (focused.current) revealLater(focused.current); });
    return () => { sub.remove(); if (timer.current) clearTimeout(timer.current); };
  }, [revealLater]);
  const focusInput = useCallback((target: unknown) => {
    if (!isMeasurable(target)) return;
    focused.current = target;
    // 키보드가 이미 떠 있으면 이것으로 맞추고, 새로 올라오면 keyboardDidShow에서 다시 맞춘다.
    revealLater(target);
  }, [revealLater]);
  const blurInput = useCallback(() => {
    focused.current = null;
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = event.nativeEvent.contentOffset.y; }, []);
  return { scrollRef, focusInput, blurInput, onScroll };
}
