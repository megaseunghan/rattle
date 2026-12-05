/* 시작 화면 X3 '오름이가 봉우리로'(2026-12-05 확정, 디자인 원본 rattle-splash README).
 * 1) 첫 프레임은 네이티브 스플래시(흰 바탕 + 가운데 오름이 200pt, app.json expo-splash-screen imageWidth 200)와 똑같이 그린다.
 * 2) 오버레이가 깔리면(onLayout) 네이티브 스플래시를 한 번만 숨기고 타임라인을 시작한다. 네이티브 스플래시를 숨기는 곳은 여기뿐이다.
 * 3) 타임라인이 끝나고 앱 준비(ready)까지 되면 오버레이를 걷고 onFinish를 한 번만 부른다. ready가 늦으면 마지막 장면(T1 아이콘과 같은 장면)에 머문다.
 * 동작 줄이기면 타임라인 없이 첫 프레임에 머물다 ready가 되면 0.2초 페이드만 한다. 콜드 스타트에서만 쓰이고(부모가 한 번 언마운트하면 끝), 햅틱은 없다. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, ReduceMotion,
  useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue,
  withDelay, withSequence, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { Ellipse, G, Path } from 'react-native-svg';
import { SplashScreen } from 'expo-router';
import { Colors } from '../../../constants/colors';
import {
  HILL_BACK, HILL_FRONT, HILL_VIEWBOX, MASCOT_BODY, MASCOT_EYES, MASCOT_MOUTH, MASCOT_VIEWBOX, PEAK_EYES, PEAK_POINT,
} from './splashPaths';

interface AnimatedSplashProps {
  /** 앱이 첫 화면을 보여 줄 준비가 됐는지(폰트·매장폰 판별·세션 확인). */
  ready: boolean;
  /** 오버레이가 완전히 사라진 뒤 한 번 호출된다. 부모는 이때 언마운트한다. */
  onFinish: () => void;
}

/** app.json expo-splash-screen의 imageWidth와 같아야 첫 프레임이 이어진다. */
export const SPLASH_MASCOT_SIZE = 200;
/** 페이드가 시작되는 시점(ms, 디자인 원본 X3 타임라인). */
export const SPLASH_TIMELINE_MS = 2150;
const FADE_MS = 350;
const REDUCED_FADE_MS = 200;
/** 디자인 원본의 기준 화면(너비 390pt). px 값은 k = W / 390을 곱한다. */
const BASE_W = 390;
/** 언덕 1단위 = W / 120pt. 130단위 아래 = 화면 밖. */
const HILL_HIDDEN = 130;
const EYE_RY = 6.5;
const PEAK_EYE_RY = 1.6;
const PEAK_SCALE = 0.32;

const EASE = {
  out: Easing.bezier(0.2, 0.8, 0.3, 1),
  sky: Easing.bezier(0.3, 0, 0.2, 1),
  move: Easing.bezier(0.5, 0, 0.3, 1),
  fade: Easing.in(Easing.quad),
};

const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);

export function AnimatedSplash({ ready, onFinish }: AnimatedSplashProps) {
  const { width: W, height: H } = useWindowDimensions();
  const reduced = useReducedMotion();
  const k = W / BASE_W;
  const u = W / 120;
  const [timelineDone, setTimelineDone] = useState(false);
  const started = useRef(false);
  const finished = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishRef = useRef(onFinish);
  useEffect(() => { finishRef.current = onFinish; }, [onFinish]);

  const overlay = useSharedValue(1);
  const blink = useSharedValue(0);
  const sky = useSharedValue(0);
  const toPeak = useSharedValue(0);
  const backY = useSharedValue(HILL_HIDDEN);
  const frontY = useSharedValue(HILL_HIDDEN);
  const peakEye = useSharedValue(0);
  const peakBlink = useSharedValue(0);

  const startTimeline = useCallback(() => {
    if (reduced) {
      setTimelineDone(true);
      return;
    }
    blink.set(withDelay(200, withSequence(withTiming(1, { duration: 125 }), withTiming(0, { duration: 125 }))));
    sky.set(withDelay(500, withTiming(1, { duration: 500, easing: EASE.sky })));
    toPeak.set(withDelay(600, withTiming(1, { duration: 500, easing: EASE.move })));
    backY.set(withDelay(700, withTiming(0, { duration: 550, easing: EASE.out })));
    frontY.set(withDelay(800, withSequence(withTiming(-4, { duration: 420, easing: EASE.out }), withTiming(0, { duration: 180 }))));
    peakEye.set(withDelay(1150, withTiming(1, { duration: 150 })));
    peakBlink.set(withDelay(1700, withSequence(withTiming(1, { duration: 100 }), withTiming(0, { duration: 100 }))));
    timer.current = setTimeout(() => setTimelineDone(true), SPLASH_TIMELINE_MS);
  }, [reduced, blink, sky, toPeak, backY, frontY, peakEye, peakBlink]);

  // 첫 프레임이 깔린 뒤 한 번만: 네이티브 스플래시를 내리고 타임라인을 시작한다(onLayout은 회전 등으로 다시 올 수 있다).
  const onFirstLayout = useCallback(() => {
    if (started.current) return;
    started.current = true;
    SplashScreen.hideAsync().catch(() => undefined);
    startTimeline();
  }, [startTimeline]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    [overlay, blink, sky, toPeak, backY, frontY, peakEye, peakBlink].forEach(value => cancelAnimation(value));
  }, [overlay, blink, sky, toPeak, backY, frontY, peakEye, peakBlink]);

  useEffect(() => {
    if (!timelineDone || !ready) return;
    const finish = () => {
      if (finished.current) return;
      finished.current = true;
      finishRef.current();
    };
    overlay.set(withTiming(0, { duration: reduced ? REDUCED_FADE_MS : FADE_MS, easing: EASE.fade, reduceMotion: ReduceMotion.Never }, ended => {
      'worklet';
      if (ended) scheduleOnRN(finish);
    }));
  }, [timelineDone, ready, reduced, overlay]);

  // 봉우리 꼭대기까지의 이동량. 원본(390×844)의 translate(118, 140)과 같아지도록 기하 위치에 보정값을 더한다.
  const peakDx = PEAK_POINT.x * u - W / 2 - 5.5 * k;
  const peakDy = H - W + PEAK_POINT.y * u - H / 2 + 10.5 * k;

  const overlayStyle = useAnimatedStyle(() => ({ opacity: overlay.get() }));
  const skyStyle = useAnimatedStyle(() => ({ transform: [{ scale: sky.get() }] }));
  const backStyle = useAnimatedStyle(() => ({ transform: [{ translateY: backY.get() * u }] }));
  const frontStyle = useAnimatedStyle(() => ({ transform: [{ translateY: frontY.get() * u }] }));
  const mascotStyle = useAnimatedStyle(() => {
    const t = toPeak.get();
    return {
      opacity: 1 - t,
      transform: [{ translateX: t * peakDx }, { translateY: t * peakDy }, { scale: 1 - t * (1 - PEAK_SCALE) }],
    };
  });
  const eyeProps = useAnimatedProps(() => ({ ry: EYE_RY * (1 - 0.9 * blink.get()) }));
  const peakEyeProps = useAnimatedProps(() => ({ opacity: peakEye.get(), ry: PEAK_EYE_RY * (1 - 0.9 * peakBlink.get()) }));

  const cx = W / 2;
  const cy = H / 2;
  const skyR = Math.hypot(cx, cy);

  return <Animated.View testID="animated-splash" onLayout={onFirstLayout} style={[styles.overlay, overlayStyle]}
    accessible accessibilityViewIsModal accessibilityRole="progressbar" accessibilityLabel="Rattle 준비 중">
    <View style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.View style={[styles.sky, { left: cx - skyR, top: cy - skyR, width: skyR * 2, height: skyR * 2, borderRadius: skyR }, skyStyle]} />
      <Animated.View style={[styles.hill, { width: W, height: W }, backStyle]}>
        <Svg width={W} height={W} viewBox={HILL_VIEWBOX}>
          <Path d={HILL_BACK} fill={Colors.brandHillBack} />
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.hill, { width: W, height: W }, frontStyle]}>
        <Svg width={W} height={W} viewBox={HILL_VIEWBOX}>
          <Path d={HILL_FRONT} fill={Colors.white} />
          {PEAK_EYES.map(eye => <AnimatedEllipse key={eye.cx} cx={eye.cx} cy={eye.cy} rx={eye.r} ry={0} opacity={0}
            fill={Colors.black} animatedProps={peakEyeProps} />)}
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.mascot, { left: cx - SPLASH_MASCOT_SIZE / 2, top: cy - SPLASH_MASCOT_SIZE / 2 }, mascotStyle]}>
        <Svg width={SPLASH_MASCOT_SIZE} height={SPLASH_MASCOT_SIZE} viewBox={MASCOT_VIEWBOX}>
          <G transform="translate(0 10)">
            <Path d={MASCOT_BODY} fill={Colors.primary} />
            {MASCOT_EYES.map(eye => <AnimatedEllipse key={eye.cx} cx={eye.cx} cy={eye.cy} rx={eye.r} ry={eye.r}
              fill={Colors.black} animatedProps={eyeProps} />)}
            <Path d={MASCOT_MOUTH} fill="none" stroke={Colors.black} strokeWidth={4} strokeLinecap="round" />
          </G>
        </Svg>
      </Animated.View>
    </View>
  </Animated.View>;
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: Colors.white, overflow: 'hidden', zIndex: 999 },
  sky: { position: 'absolute', backgroundColor: Colors.primary, transform: [{ scale: 0 }] },
  hill: { position: 'absolute', left: 0, bottom: 0 },
  mascot: { position: 'absolute', width: SPLASH_MASCOT_SIZE, height: SPLASH_MASCOT_SIZE, transformOrigin: 'bottom' },
});
