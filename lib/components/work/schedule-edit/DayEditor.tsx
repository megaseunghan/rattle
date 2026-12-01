/**
 * 근무표 편집 요일 한 칸 고치기(SCHED A안): 근무/쉬는 날 → 시작/끝 → 시·분 휠(1분 단위).
 * 끝 < 시작은 '다음 날'로 보이고 허용한다. 시작 = 끝만 그 자리에서 막는다(사용자 결정 2026-12-01 Q2).
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Type } from '../../../../constants/designTokens';
import { ClosingTimeWheel } from '../../ClosingTimeWheel';
import { NumericText } from '../../ui/NumericText';
import { durationText } from '../../../work/payEstimate';
import { isOvernight, shiftMinutes } from '../../../utils/overnightShift';
import { joinTime, splitTime, WEEKDAY, type DayShift, type Shift } from '../../../work/scheduleEdit';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const noop = () => undefined;

interface Props {
  day: number;
  value: DayShift;
  /** 근무로 바꿀 때 넣을 시간 */
  fallback: Shift;
  disabled: boolean;
  onChange: (value: DayShift) => void;
}

export function DayEditor({ day, value, fallback, disabled, onChange }: Props) {
  const [field, setField] = useState<'start' | 'end'>('start');
  const shift = value;
  const current = shift ? splitTime(field === 'start' ? shift.start : shift.end) : null;
  const minutes = shift ? shiftMinutes(shift.start, shift.end) : null;
  const overnight = !!shift && isOvernight(shift.start, shift.end);
  const setPart = (part: 'hour' | 'minute', index: number) => {
    if (!shift || !current) return;
    const next = joinTime(part === 'hour' ? index : current.hour, part === 'minute' ? index : current.minute);
    onChange(field === 'start' ? { ...shift, start: next } : { ...shift, end: next });
  };
  return <View style={s.root} testID={`schedule-edit-day-editor-${day}`}>
    <View style={s.kinds}>
      {([true, false] as const).map(working => {
        const selected = working === !!shift;
        return <Pressable key={String(working)} accessibilityRole="radio" accessibilityState={{ selected, disabled }} disabled={disabled}
          onPress={() => { if (selected) return; onChange(working ? { ...fallback } : null); setField('start'); }}
          style={[s.kind, selected && s.kindOn]}>
          <Text style={[s.kindText, selected && s.kindTextOn]}>{working ? '근무' : '쉬는 날'}</Text>
        </Pressable>;
      })}
    </View>
    {!shift ? <Text style={s.off}>{WEEKDAY[day]}요일은 쉬어요</Text> : <>
      <View style={s.fields}>
        {(['start', 'end'] as const).map(key => {
          const selected = field === key;
          const text = key === 'start' ? shift.start : `${overnight ? '다음 날 ' : ''}${shift.end}`;
          return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled}
            accessibilityLabel={`${key === 'start' ? '시작' : '끝'} ${text}`} onPress={() => setField(key)}
            style={[s.field, selected && s.fieldOn]} testID={`schedule-edit-field-${key}`}>
            <Text style={[s.fieldLabel, selected && s.fieldTextOn]}>{key === 'start' ? '시작' : '끝'}</Text>
            <NumericText style={[s.fieldValue, selected && s.fieldTextOn, minutes == null && key === 'end' && s.bad]}>{text}</NumericText>
          </Pressable>;
        })}
      </View>
      {current && <View style={s.wheel}>
        <View style={s.band} pointerEvents="none" />
        <ClosingTimeWheel key={`${field}-h`} label={`${field === 'start' ? '시작' : '끝'} 시`} options={HOURS} index={current.hour}
          disabled={disabled} numeric onChange={index => setPart('hour', index)} onMoving={noop} testID={`schedule-edit-wheel-${field}-hour`} />
        <Text style={s.unit}>시</Text>
        <ClosingTimeWheel key={`${field}-m`} label={`${field === 'start' ? '시작' : '끝'} 분`} options={MINUTES} index={current.minute}
          disabled={disabled} numeric onChange={index => setPart('minute', index)} onMoving={noop} testID={`schedule-edit-wheel-${field}-minute`} />
        <Text style={s.unit}>분</Text>
      </View>}
      {minutes == null
        ? <Text style={s.error} accessibilityLiveRegion="polite" testID="schedule-edit-same-time">시작과 끝이 같아요. 끝 시각을 다시 골라 주세요</Text>
        : <Text style={s.duration}>하루 <Text style={s.durationStrong}>{durationText(minutes)}</Text>{overnight ? ' · 다음 날 끝나요' : ''}</Text>}
    </>}
  </View>;
}

const s = StyleSheet.create({
  root: { paddingTop: 4, paddingBottom: 12 },
  kinds: { flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: 12 },
  kind: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  kindOn: { backgroundColor: Colors.bg },
  kindText: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray700 },
  kindTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  off: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, textAlign: 'center', paddingVertical: 10 },
  fields: { flexDirection: 'row', gap: 8 },
  field: { flex: 1, minHeight: 56, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', gap: 1 },
  fieldOn: { backgroundColor: Colors.bg },
  fieldLabel: { fontFamily: Fonts.wantedRegular, fontSize: 12, color: Colors.gray500 },
  fieldValue: { fontFamily: Fonts.geistSemiBold, fontSize: 18, color: Colors.black },
  fieldTextOn: { color: Colors.action },
  bad: { color: Colors.danger },
  wheel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 8, paddingHorizontal: 24 },
  band: { position: 'absolute', left: 0, right: 0, top: 68, height: 44, borderRadius: 12, backgroundColor: Colors.gray100 },
  unit: { width: 22, fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray500 },
  error: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.danger, textAlign: 'center', minHeight: 20, marginTop: 2 },
  duration: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center', minHeight: 20, marginTop: 2 },
  durationStrong: { fontFamily: Fonts.geistSemiBold, color: Colors.gray700 },
});
