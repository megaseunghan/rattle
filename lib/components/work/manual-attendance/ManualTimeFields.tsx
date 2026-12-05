/**
 * 출근·퇴근 시각 줄과 시·분 휠(관리자 출퇴근 기록 시트). 줄을 누르면 그 줄의 휠이 열린다.
 * clock_out 모드의 출근 줄은 이미 찍힌 시각이라 읽기만 한다. 비어 있는 줄을 처음 열면 기본 시각(09:00·18:00)에 휠이 선다.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { ClosingTimeWheel } from '../../ClosingTimeWheel';
import { NumericText } from '../../ui/NumericText';
import type { PunchKind } from '../../../work/correctionDraft';
import { clockText, DEFAULT_CLOCK, type ClockTime, type ManualDraft } from './manualAttendanceValues';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const LABEL: Record<PunchKind, string> = { clock_in: '출근', clock_out: '퇴근' };

export interface ManualTimeFieldsProps {
  draft: ManualDraft;
  /** clock_out 모드: 이미 찍힌 출근 'HH:MM'(읽기 전용). 없으면 출근도 고른다. */
  fixedClockIn: string | null;
  /** 퇴근이 다음 날인지(자정을 넘긴 근무) */
  outNextDay: boolean;
  disabled: boolean;
  onChange: (draft: ManualDraft) => void;
  onMoving: (moving: boolean) => void;
}

type Field = 'clockIn' | 'clockOut';
const KIND: Record<Field, PunchKind> = { clockIn: 'clock_in', clockOut: 'clock_out' };

export function ManualTimeFields({ draft, fixedClockIn, outNextDay, disabled, onChange, onMoving }: ManualTimeFieldsProps) {
  const [open, setOpen] = useState<Field | null>(null);
  const [hourMoving, setHourMoving] = useState(false);
  const [minuteMoving, setMinuteMoving] = useState(false);
  const setMoving = (part: 'hour' | 'minute', value: boolean) => {
    if (part === 'hour') setHourMoving(value); else setMinuteMoving(value);
    onMoving(value || (part === 'hour' ? minuteMoving : hourMoving));
  };
  function toggle(field: Field) {
    if (disabled) return;
    if (open === field) { setOpen(null); return; }
    if (!draft[field]) onChange({ ...draft, [field]: DEFAULT_CLOCK[KIND[field]] });
    setOpen(field);
  }
  const value = open ? draft[open] : null;
  const setPart = (patch: Partial<ClockTime>) => {
    if (!open || disabled) return;
    onChange({ ...draft, [open]: { ...(draft[open] ?? DEFAULT_CLOCK[KIND[open]]), ...patch } });
  };
  return <View>
    {fixedClockIn
      ? <View style={s.row} accessible accessibilityLabel={`출근 ${fixedClockIn}, 찍힌 시각`}>
        <Text style={s.label}>출근</Text>
        <NumericText style={s.value}>{fixedClockIn}</NumericText>
        <Text style={s.caption}>찍힌 시각</Text>
      </View>
      : <TimeRow field="clockIn" time={draft.clockIn} open={open === 'clockIn'} disabled={disabled} onPress={() => toggle('clockIn')} />}
    <TimeRow field="clockOut" time={draft.clockOut} nextDay={outNextDay} open={open === 'clockOut'} disabled={disabled} onPress={() => toggle('clockOut')} />
    {open && value && <View style={s.wheel}>
      <View style={s.band} pointerEvents="none" />
      <ClosingTimeWheel label="시" options={HOURS} index={value.hour} disabled={disabled} numeric
        onChange={hour => setPart({ hour })} onMoving={moving => setMoving('hour', moving)} testID="manual-wheel-hour" />
      <Text style={s.colon}>:</Text>
      <ClosingTimeWheel label="분" options={MINUTES} index={value.minute} disabled={disabled} numeric
        onChange={minute => setPart({ minute })} onMoving={moving => setMoving('minute', moving)} testID="manual-wheel-minute" />
    </View>}
  </View>;
}

function TimeRow({ field, time, nextDay = false, open, disabled, onPress }: {
  field: Field; time: ClockTime | null; nextDay?: boolean; open: boolean; disabled: boolean; onPress: () => void;
}) {
  const label = LABEL[KIND[field]];
  const text = time ? `${nextDay ? '다음 날 ' : ''}${clockText(time)}` : null;
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${text ?? '시각 고르기'}`} accessibilityState={{ expanded: open, disabled }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [s.row, pressed && s.pressed]}>
    <Text style={s.label}>{label}</Text>
    {text ? <NumericText style={[s.value, open && s.valueOpen]}>{text}</NumericText> : <Text style={s.pick}>시각 고르기</Text>}
  </Pressable>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.hairline },
  label: { width: 46, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray600 },
  value: { flex: 1, fontFamily: Fonts.geistSemiBold, fontSize: Type.lg, color: Colors.black },
  valueOpen: { color: Colors.action },
  caption: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  pick: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  pressed: { opacity: 0.6 },
  wheel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8, paddingHorizontal: 40 },
  band: { position: 'absolute', left: 0, right: 0, top: 68, height: 44, borderRadius: Radius.field, backgroundColor: Colors.gray100 },
  colon: { fontFamily: Fonts.geistSemiBold, fontSize: 20, color: Colors.gray700 },
});
