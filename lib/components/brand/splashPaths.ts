/* 시작 화면 X3 '오름이가 봉우리로'의 SVG 경로(디자인 원본 rattle-splash/paths.ts, 2026-12-05 확정).
 * 좌표계
 * - MASCOT_*: viewBox '-10 0 240 240' = 네이티브 스플래시 assets/images/splash-icon.png와 같은 좌표. 몸통은 translate(0 10) 안에 그린다.
 * - HILL_*  : viewBox '0 0 120 120' = 앱 아이콘 T1과 같은 좌표. 화면 너비 W에 맞춰 W×W로 화면 맨 아래에 붙인다.
 * 색은 constants/colors.ts 토큰(primary·brandHillBack·white·black)을 쓴다. */
import { OREUMI_BODY } from './Oreumi';

export const MASCOT_VIEWBOX = '-10 0 240 240';
export const MASCOT_BODY = OREUMI_BODY;
export const MASCOT_EYES = [
  { cx: 104, cy: 130, r: 6.5 },
  { cx: 140, cy: 126, r: 6.5 },
] as const;
export const MASCOT_MOUTH = 'M115 144C119 149 126 149 130 143';

export const HILL_VIEWBOX = '0 0 120 120';
export const HILL_BACK = 'M-60 70L-14.0 70.0C-11.0 68.3 -1.3 63.0 4.0 60.0C9.3 57.0 13.7 53.0 18.0 52.0C22.3 51.0 25.7 52.0 30.0 54.0C34.3 56.0 39.0 62.7 44.0 64.0C49.0 65.3 55.3 64.7 60.0 62.0C64.7 59.3 68.3 51.7 72.0 48.0C75.7 44.3 78.3 41.0 82.0 40.0C85.7 39.0 89.7 40.0 94.0 42.0C98.3 44.0 101.3 49.3 108.0 52.0C114.7 54.7 129.7 57.0 134.0 58.0L180 58L180 260L-60 260Z';
export const HILL_FRONT = 'M-60 100L-14.0 100.0C-10.0 99.0 3.0 96.0 10.0 94.0C17.0 92.0 22.3 88.7 28.0 88.0C33.7 87.3 39.0 90.7 44.0 90.0C49.0 89.3 53.7 88.0 58.0 84.0C62.3 80.0 66.3 72.7 70.0 66.0C73.7 59.3 77.0 50.3 80.0 44.0C83.0 37.7 85.5 31.8 88.0 28.0C90.5 24.2 92.7 22.2 95.0 21.0C97.3 19.8 99.5 19.8 102.0 21.0C104.5 22.2 107.0 24.8 110.0 28.0C113.0 31.2 116.0 36.7 120.0 40.0C124.0 43.3 131.7 46.7 134.0 48.0L180 48L180 260L-60 260Z';
/** 앞 언덕 정상에 뜨는 오름이 눈(HILL 좌표계). */
export const PEAK_EYES = [
  { cx: 94.5, cy: 31, r: 1.6 },
  { cx: 101.5, cy: 30, r: 1.6 },
] as const;
/** 봉우리 꼭대기(HILL 좌표계): 오름이가 빨려 들어가는 목표 지점. */
export const PEAK_POINT = { x: 98, y: 30 } as const;
