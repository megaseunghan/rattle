/* 오름이 — Rattle 마스코트(W1 · 미니멀, 2026-12-05 확정). 원본 SVG: docs/brand/oreumi/svg/
 * 지금 쓰는 곳: 홈 상단 바 매장 이름 옆 로고(basic, 28pt)뿐이다. 다른 자리는 사용자가 정한 뒤에 넣는다.
 * 규칙 요약(원본 README):
 * - 표정: basic 평소 안내 · smile 할 일을 마침 · joy 숫자가 좋아짐 · worry 기준 초과(숫자 경고) · alert 래틀 알림 · sleep 보여줄 게 없음.
 * - 크기: 24pt(목록 행·칩) · 48pt(카드·토스트) · 96~120pt(빈 화면·완료·온보딩). 64pt보다 작으면 작은 크기용 얼굴(눈·입을 키운 것)을 자동으로 쓴다.
 * - 한 화면에 한 마리만, 주변 여백은 크기의 1/4 이상, 색은 바꾸지 않는다.
 * - 쓰지 않는 곳: 매출·손익 숫자 바로 옆, 결제·급여 확정 같은 신중한 확인 창, 앱 오류 화면(worry는 숫자 경고용).
 * - 옆에 같은 뜻의 글이 있으면 decorative로 스크린 리더에서 숨긴다.
 * 앱은 라이트 모드만 쓰므로(userInterfaceStyle: light) 다크용 몸 색은 넣지 않는다. */
import Svg, { Circle, Path } from 'react-native-svg';
import { Colors } from '../../../constants/colors';

export type OreumiExpression = 'basic' | 'smile' | 'joy' | 'worry' | 'alert' | 'sleep';

type FacePart =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'path'; d: string; width: number };

/** 시작 화면(AnimatedSplash)과 같은 몸통 경로. 좌표계만 다르다(이쪽은 몸통에 맞춘 viewBox). */
export const OREUMI_BODY = 'M24.0 182.0C23.7 176.7 21.0 159.7 22.0 150.0C23.0 140.3 26.0 131.3 30.0 124.0C34.0 116.7 40.0 110.7 46.0 106.0C52.0 101.3 59.7 99.3 66.0 96.0C72.3 92.7 78.3 91.0 84.0 86.0C89.7 81.0 95.0 72.7 100.0 66.0C105.0 59.3 109.3 51.3 114.0 46.0C118.7 40.7 123.3 36.3 128.0 34.0C132.7 31.7 137.7 31.0 142.0 32.0C146.3 33.0 150.3 35.7 154.0 40.0C157.7 44.3 160.7 50.0 164.0 58.0C167.3 66.0 171.0 77.0 174.0 88.0C177.0 99.0 180.0 112.3 182.0 124.0C184.0 135.7 185.7 148.3 186.0 158.0C186.3 167.7 184.3 178.0 184.0 182.0C182 194 170 198 150 198L60 198C38 198 24 194 24 182Z';
const VIEWBOX = '14 25 180 180';
/** 이 크기(pt)보다 작으면 작은 크기용 얼굴을 쓴다. */
export const OREUMI_SMALL_BELOW = 64;

const FACES: Record<'regular' | 'small', Record<OreumiExpression, FacePart[]>> = {
  regular: {
    basic: [{ kind: 'circle', cx: 104, cy: 130, r: 6.5 }, { kind: 'circle', cx: 140, cy: 126, r: 6.5 }],
    smile: [{ kind: 'circle', cx: 104, cy: 130, r: 6.5 }, { kind: 'circle', cx: 140, cy: 126, r: 6.5 }, { kind: 'path', d: 'M115 144C119 149 126 149 130 143', width: 4 }],
    joy: [{ kind: 'path', d: 'M96 132C99 124 109 124 112 132', width: 5 }, { kind: 'path', d: 'M132 128C135 120 145 120 148 128', width: 5 }],
    worry: [{ kind: 'circle', cx: 104, cy: 132, r: 5.5 }, { kind: 'circle', cx: 140, cy: 128, r: 5.5 }, { kind: 'path', d: 'M114 148C118 144 122 148 126 145', width: 3.5 }],
    alert: [{ kind: 'circle', cx: 104, cy: 128, r: 8.5 }, { kind: 'circle', cx: 140, cy: 124, r: 8.5 }, { kind: 'circle', cx: 122, cy: 148, r: 3.5 }],
    sleep: [{ kind: 'path', d: 'M96 130H112', width: 5 }, { kind: 'path', d: 'M132 126H148', width: 5 }],
  },
  small: {
    basic: [{ kind: 'circle', cx: 101, cy: 130, r: 11 }, { kind: 'circle', cx: 143, cy: 125, r: 11 }],
    smile: [{ kind: 'circle', cx: 101, cy: 128, r: 10.5 }, { kind: 'circle', cx: 143, cy: 123, r: 10.5 }, { kind: 'path', d: 'M111 148C117 156 128 156 134 147', width: 7 }],
    joy: [{ kind: 'path', d: 'M89 134C94 121 109 121 114 134', width: 8.5 }, { kind: 'path', d: 'M130 129C135 116 150 116 155 129', width: 8.5 }],
    worry: [{ kind: 'circle', cx: 101, cy: 132, r: 10 }, { kind: 'circle', cx: 143, cy: 127, r: 10 }, { kind: 'path', d: 'M109 153C115 146 121 154 127 148', width: 6.5 }],
    alert: [{ kind: 'circle', cx: 101, cy: 126, r: 13 }, { kind: 'circle', cx: 143, cy: 121, r: 13 }, { kind: 'circle', cx: 122, cy: 153, r: 5.5 }],
    sleep: [{ kind: 'path', d: 'M89 130H114', width: 8.5 }, { kind: 'path', d: 'M130 125H155', width: 8.5 }],
  },
};

const LABEL: Record<OreumiExpression, string> = {
  basic: '오름이', smile: '방긋 웃는 오름이', joy: '신난 오름이',
  worry: '걱정하는 오름이', alert: '알림을 알리는 오름이', sleep: '자고 있는 오름이',
};

interface OreumiProps {
  expression?: OreumiExpression;
  size?: number;
  /** 옆 글과 뜻이 같은 장식이면 true: 스크린 리더가 두 번 읽지 않게 숨긴다. */
  decorative?: boolean;
  accessibilityLabel?: string;
}

export function Oreumi({ expression = 'basic', size = 96, decorative = false, accessibilityLabel }: OreumiProps) {
  const face = FACES[size < OREUMI_SMALL_BELOW ? 'small' : 'regular'][expression];
  const a11y = decorative
    ? { accessible: false, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const }
    : { accessible: true, accessibilityRole: 'image' as const, accessibilityLabel: accessibilityLabel ?? LABEL[expression] };
  return (
    <Svg width={size} height={size} viewBox={VIEWBOX} testID={`oreumi-${expression}`} {...a11y}>
      <Path d={OREUMI_BODY} fill={Colors.primary} />
      {face.map((part, i) =>
        part.kind === 'circle'
          ? <Circle key={i} cx={part.cx} cy={part.cy} r={part.r} fill={Colors.black} />
          : <Path key={i} d={part.d} fill="none" stroke={Colors.black} strokeWidth={part.width} strokeLinecap="round" />,
      )}
    </Svg>
  );
}
