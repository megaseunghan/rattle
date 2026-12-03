/**
 * M05 관리자 근무시간 휠(시안 WP-v1 B안, 확정 2026-12-03).
 * - 근무 시간: 시(0~24) + 분(0~59, 1분 단위). 하루 최대 24시간(1,440분)이라 24시를 고르면 분은 0으로 맞춘다.
 * - 날짜: 그 달에서 고를 수 있는 날만(오늘 이후·이미 넣은 날 제외).
 * 공용 DurationWheel은 10분 단위라 일별 실근무 분 입력에 맞지 않아 여기 따로 둔다.
 */
import { Text, View } from 'react-native';
import { WheelColumn } from '../../pickers';
import { wheelStyles as styles } from '../../pickers/DateWheel';
import { formatKoreanDate } from '../../pickers';

export const DAY_MAX_MINUTES = 24 * 60;
const HOURS = Array.from({ length: 25 }, (_, i) => String(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i));

export function MinutesWheel({ value, onChange, disabled }: { value: number; onChange: (minutes: number) => void; disabled?: boolean }) {
  const bounded = Math.max(0, Math.min(DAY_MAX_MINUTES, Math.round(value)));
  const hours = Math.floor(bounded / 60), minutes = bounded % 60;
  return <View>
    <View style={styles.labels} importantForAccessibility="no-hide-descendants">
      {['시간', '분'].map(unit => <Text key={unit} style={styles.label}>{unit}</Text>)}
    </View>
    <View style={styles.wheel}>
      <View pointerEvents="none" style={styles.band} />
      <WheelColumn label="시간" unit="시간" options={HOURS} index={hours} disabled={disabled}
        onChange={i => onChange(i === 24 ? DAY_MAX_MINUTES : i * 60 + minutes)} />
      <WheelColumn label="분" unit="분" options={MINUTES} index={minutes} disabled={disabled || hours === 24}
        onChange={i => onChange(hours * 60 + i)} />
    </View>
  </View>;
}

export function DayWheel({ days, value, onChange, disabled }: { days: readonly string[]; value: string; onChange: (iso: string) => void; disabled?: boolean }) {
  const index = Math.max(0, days.indexOf(value));
  return <View style={styles.wheel}>
    <View pointerEvents="none" style={styles.band} />
    <WheelColumn label="근무일" options={days.map(day => formatKoreanDate(day).replace(/^\d{4}년 /, ''))} index={index}
      numeric={false} disabled={disabled} onChange={i => onChange(days[i])} />
  </View>;
}
