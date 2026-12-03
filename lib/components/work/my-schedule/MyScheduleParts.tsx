/**
 * S18 내 근무 요일 조각(시안 WP-v1, 확정 2026-12-03 · docs/intent/근무-급여-세부-화면.md).
 * 근무표 편집(S55) 사람 시트의 요일 줄·요일 고치기를 그대로 쓴다.
 * 근무표에 행이 없는 요일은 '정하지 않음', 쉬는 날로 정한 요일은 '쉬는 날'로 나눠 보인다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { Chip } from '../../payroll/payrollUi';
import { hoursDecimal } from '../../../work/storeBoard';
import { shiftMinutes } from '../../../utils/overnightShift';
import {
  defaultShift, isInvalidShift, requestDiff, sameShift, setDay, shiftText, WEEK_ORDER, WEEKDAY, type DayShift, type Week,
} from '../../../work/scheduleEdit';
import type { ScheduleDayInput } from '../../../../types';
import { DayEditor } from '../schedule-edit/DayEditor';
import { agoText } from '../schedule-edit/RequestReview';

/** 근무표에 행이 없고 고치지도 않은 요일. */
const UNSET = '정하지 않음';

function dayText(value: DayShift, unset: boolean): string {
  return !value && unset ? UNSET : shiftText(value);
}

/** 화면 읽기용 요일 설명(예: '수요일 10:00–19:00 근무'). */
function dayLabel(day: number, value: DayShift, unset: boolean): string {
  if (!value) return `${WEEKDAY[day]}요일 ${unset ? UNSET : '쉬는 날'}`;
  return `${WEEKDAY[day]}요일 ${shiftText(value).replace('–', '부터 ').replace('익일 ', '다음 날 ')}까지 근무`;
}

export function PendingCard({ base, days, requestedAt }: { base: Week; days: readonly ScheduleDayInput[]; requestedAt?: string }) {
  const rows = requestDiff(base, days);
  return <View style={s.card} testID="schedule-pending-card">
    <View style={s.cardHead}>
      <Text style={s.cardTitle}>보낸 요청</Text>
      <Chip label="확인 기다리는 중" tone="blue" />
    </View>
    {!!requestedAt && <Text style={s.cardSub}>{agoText(requestedAt)}에 보냈어요 · 확인될 때까지 고칠 수 없어요</Text>}
    {rows.map(row => <View key={row.day} style={s.diffRow}>
      <Text style={s.diffDay}>{WEEKDAY[row.day]}</Text>
      <NumericText style={[s.before, !row.before && s.offText]}>{shiftText(row.before)}</NumericText>
      <Text style={s.arrow}>→</Text>
      <NumericText style={[s.after, !row.after && s.offText]}>{shiftText(row.after)}</NumericText>
    </View>)}
  </View>;
}

interface DayListProps {
  base: Week;
  draft: Week;
  /** 근무표에 행이 있는 요일 */
  defined: ReadonlySet<number>;
  open: number | null;
  locked: boolean;
  onToggle: (day: number) => void;
  onChange: (week: Week) => void;
}

export function DayList({ base, draft, defined, open, locked, onToggle, onChange }: DayListProps) {
  return <View style={s.list}>
    {WEEK_ORDER.map((day, index) => {
      const value = draft[day];
      const isOpen = open === day;
      const changed = !sameShift(value, base[day]);
      const unset = !defined.has(day) && !changed;
      const invalid = isInvalidShift(value);
      const minutes = value ? shiftMinutes(value.start, value.end) : null;
      return <View key={day} testID={`schedule-day-${day}`}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen, disabled: locked }} disabled={locked}
          accessibilityLabel={`${dayLabel(day, value, unset)}${changed ? `, 고친 요일, 원래 ${dayText(base[day], !defined.has(day))}` : ''}`}
          onPress={() => onToggle(day)} style={[s.row, index > 0 && s.rowBorder, locked && s.locked]}>
          <Text style={[s.day, (isOpen || changed) && s.blue]}>{WEEKDAY[day]}</Text>
          <View style={s.value}>
            <NumericText style={[s.time, !value && s.offTime, changed && s.blue]}>{dayText(value, unset)}</NumericText>
            {invalid ? <Text style={s.badSmall}>시작과 끝이 같아요</Text>
              : changed && <Text style={s.small}>원래 <NumericText style={s.smallStruck}>{dayText(base[day], !defined.has(day))}</NumericText></Text>}
          </View>
          {minutes != null && <NumericText style={s.hours}>{hoursDecimal(minutes)}시간</NumericText>}
          {!locked && <AppIcon name={isOpen ? 'chevron-down' : 'chevron-forward'} size={18} color={Colors.gray400} />}
        </Pressable>
        {isOpen && !locked && <View style={s.editor}>
          <DayEditor day={day} value={value} fallback={defaultShift(draft)} disabled={locked}
            onChange={next => onChange(setDay(draft, day, next))} />
        </View>}
      </View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  card: { ...CardStyle, padding: 18, gap: 6 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.black },
  cardSub: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 19, color: Colors.gray500, marginBottom: 2 },
  diffRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  diffDay: { width: 24, fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  before: { fontFamily: Fonts.geistMedium, fontSize: Type.base, color: Colors.gray400, textDecorationLine: 'line-through' },
  arrow: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray400 },
  after: { fontFamily: Fonts.geistSemiBold, fontSize: Type.base, color: Colors.action },
  offText: { fontFamily: Fonts.wantedMedium },
  list: { ...CardStyle, paddingHorizontal: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.hairline },
  locked: { opacity: 0.55 },
  day: { width: 28, fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.black },
  blue: { color: Colors.action },
  value: { flex: 1, minWidth: 0 },
  time: { fontFamily: Fonts.geistSemiBold, fontSize: 16, color: Colors.black },
  offTime: { fontFamily: Fonts.wantedMedium, color: Colors.gray400 },
  small: { fontFamily: Fonts.wantedMedium, fontSize: 12.5, color: Colors.gray500, marginTop: 1 },
  smallStruck: { fontFamily: Fonts.geistMedium, color: Colors.gray400, textDecorationLine: 'line-through' },
  badSmall: { fontFamily: Fonts.wantedMedium, fontSize: 12.5, color: Colors.danger, marginTop: 1 },
  hours: { fontFamily: Fonts.geistMedium, fontSize: Type.sm, color: Colors.gray500 },
  editor: { paddingBottom: 4 },
});
