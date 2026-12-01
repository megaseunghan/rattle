/**
 * 근무표 편집 사람 시트(SCHED A안): 7요일 줄 → 요일을 누르면 그 자리에서 고치기. 고친 요일은 파랑 + '원래 ~~12:00–18:00~~'.
 * 신청이 있는 사람은 먼저 '이미 신청된 스케줄이 있어요 · 확인해 볼까요?' [그냥 고치기 | 신청 확인하기].
 * '다 고쳤어요'는 시트만 닫는다. 저장은 화면 아래 '저장하기'로 한 번에 한다.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../WorkSheet';
import { hoursDecimal } from '../../../work/storeBoard';
import { shiftMinutes } from '../../../utils/overnightShift';
import {
  defaultShift, isInvalidShift, sameShift, setDay, shiftText, WEEK_ORDER, WEEKDAY, weekTotalText, type Week,
} from '../../../work/scheduleEdit';
import type { EditPerson, PendingRequest, ReviewState } from '../../../hooks/useScheduleEdit';
import { DayEditor } from './DayEditor';
import { agoText, RequestReview, reviewMessage } from './RequestReview';

export type PersonSheetMode = 'ask' | 'request' | 'edit';

interface Props {
  person: EditPerson | null;
  initialMode: PersonSheetMode;
  base: Week;
  draft: Week;
  request: PendingRequest | null;
  review: ReviewState;
  locked: boolean;
  onChange: (week: Week) => void;
  onReview: (request: PendingRequest, approve: boolean, note: string) => void;
  onClose: () => void;
}

export function PersonSheet({ person, initialMode, base, draft, request, review, locked, onChange, onReview, onClose }: Props) {
  const [mode, setMode] = useState<PersonSheetMode>(initialMode);
  const [open, setOpen] = useState<number | null>(null);
  const [handled, setHandled] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => { setMode(initialMode); setOpen(null); setHandled(null); }, [person?.employeeId, initialMode]);
  // 신청을 처리해 목록에서 빠지면 고치기로 돌아오고 결과 문구만 남긴다.
  useEffect(() => {
    if (!request && mode !== 'edit') { setMode('edit'); }
    if (request && review?.id === request.id && review.kind !== 'saving') setHandled({ id: request.id, name: request.employee_name });
  }, [request, mode, review]);
  if (!person) return <WorkSheet visible={false} title="" onClose={onClose}><View /></WorkSheet>;
  const title = `${person.name} · ${person.roleLabel}`;
  const changed = WEEK_ORDER.some(day => !sameShift(draft[day], base[day]));
  const handledMessage = handled && review?.id === handled.id ? reviewMessage(review, handled.name) : null;

  if (request && mode === 'ask') return <WorkSheet visible title={title} onClose={onClose}>
    <View style={s.ask}>
      <Text style={s.askTitle}>이미 신청된 스케줄이 있어요</Text>
      <Text style={s.sub}>{agoText(request.requested_at)} · 바뀌는 요일 {request.days.length}개. 확인해 볼까요?</Text>
    </View>
    <View style={s.buttons}>
      <Pressable accessibilityRole="button" onPress={() => setMode('edit')} style={[s.button, s.secondary]} testID="schedule-ask-edit">
        <Text style={s.secondaryText}>그냥 고치기</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => setMode('request')} style={[s.button, s.primary]} testID="schedule-ask-request">
        <Text style={s.primaryText}>신청 확인하기</Text>
      </Pressable>
    </View>
  </WorkSheet>;

  if (request && mode === 'request') return <WorkSheet visible title={title} onClose={onClose}>
    <Text style={s.sub}>{agoText(request.requested_at)}에 보낸 스케줄 변경 신청이에요</Text>
    <RequestReview request={request} base={base} draft={draft} review={review} locked={locked} showName={false}
      onReview={(approve, note) => onReview(request, approve, note)} />
    <Pressable accessibilityRole="button" onPress={() => setMode('edit')} style={s.textButton}>
      <Text style={s.quietButtonText}>신청과 다르게 직접 고치기</Text>
    </Pressable>
  </WorkSheet>;

  return <WorkSheet visible title={title} onClose={onClose}>
    <View style={s.subRow}>
      <Text style={s.sub}>한 주 {changed
        ? <><NumericText style={s.struck}>{weekTotalText(base)}</NumericText> → <NumericText style={s.subStrong}>{weekTotalText(draft)}</NumericText></>
        : <NumericText style={s.subStrong}>{weekTotalText(draft)}</NumericText>}</Text>
      {request && <Pressable accessibilityRole="button" onPress={() => setMode('request')} style={s.inlineLink}>
        <Text style={s.textButtonText}>신청 보기</Text>
      </Pressable>}
    </View>
    {!!handledMessage && <Text accessibilityLiveRegion="polite" style={s.result}>{handledMessage}</Text>}
    {WEEK_ORDER.map(day => {
      const value = draft[day];
      const isOpen = open === day;
      const dayChanged = !sameShift(value, base[day]);
      const invalid = isInvalidShift(value);
      const minutes = value ? shiftMinutes(value.start, value.end) : null;
      return <View key={day}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen, disabled: locked }} disabled={locked}
          accessibilityLabel={`${WEEKDAY[day]}요일 ${shiftText(value)}${dayChanged ? `, 고친 요일, 원래 ${shiftText(base[day])}` : ''}`}
          onPress={() => setOpen(isOpen ? null : day)} style={[s.row, isOpen && s.rowOpen]} testID={`schedule-edit-day-${day}`}>
          <Text style={[s.day, (isOpen || dayChanged) && s.blue]}>{WEEKDAY[day]}</Text>
          <View style={s.value}>
            <NumericText style={[s.time, !value && s.offTime, dayChanged && s.blue]}>{shiftText(value)}</NumericText>
            {invalid ? <Text style={s.badSmall}>시작과 끝이 같아요</Text>
              : dayChanged && <Text style={s.small}>원래 <NumericText style={s.smallStruck}>{shiftText(base[day])}</NumericText></Text>}
          </View>
          {minutes != null && <NumericText style={s.hours}>{hoursDecimal(minutes)}시간</NumericText>}
          <AppIcon name={isOpen ? 'chevron-down' : 'chevron-forward'} size={18} color={Colors.gray400} />
        </Pressable>
        {isOpen && <DayEditor day={day} value={value} fallback={defaultShift(draft)} disabled={locked}
          onChange={next => onChange(setDay(draft, day, next))} />}
      </View>;
    })}
    <View style={s.foot}>
      <Pressable accessibilityRole="button" onPress={onClose} style={[s.button, s.primary, s.full]} testID="schedule-person-done">
        <Text style={s.primaryText}>다 고쳤어요</Text>
      </Pressable>
    </View>
  </WorkSheet>;
}

const s = StyleSheet.create({
  ask: { paddingTop: 8, paddingBottom: 4 },
  askTitle: { fontFamily: Fonts.wantedBold, fontSize: 18, color: Colors.black, marginBottom: 6 },
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, marginBottom: 6 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  subStrong: { fontFamily: Fonts.geistSemiBold, color: Colors.gray700 },
  struck: { fontFamily: Fonts.geistMedium, color: Colors.gray400, textDecorationLine: 'line-through' },
  inlineLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4, marginTop: -6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.hairline },
  rowOpen: { borderBottomColor: 'transparent' },
  day: { width: 28, fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.black },
  blue: { color: Colors.action },
  value: { flex: 1, minWidth: 0 },
  time: { fontFamily: Fonts.geistSemiBold, fontSize: 16, color: Colors.black },
  offTime: { fontFamily: Fonts.wantedMedium, color: Colors.gray400 },
  small: { fontFamily: Fonts.wantedMedium, fontSize: 12.5, color: Colors.gray500, marginTop: 1 },
  smallStruck: { fontFamily: Fonts.geistMedium, color: Colors.gray400, textDecorationLine: 'line-through' },
  badSmall: { fontFamily: Fonts.wantedMedium, fontSize: 12.5, color: Colors.danger, marginTop: 1 },
  hours: { fontFamily: Fonts.geistMedium, fontSize: Type.sm, color: Colors.gray500 },
  foot: { marginTop: 16 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 16 },
  button: { flex: 1, minHeight: 48, borderRadius: Radius.field, alignItems: 'center', justifyContent: 'center' },
  full: { minHeight: 52, borderRadius: 14 },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  textButtonText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  quietButtonText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  result: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.action, marginBottom: 4 },
});
