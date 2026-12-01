/**
 * 스케줄 변경 신청 비교·승인·반려(SCHED A안). 바뀌는 요일만 지금(취소선) → 신청 + 한 주 합계 전후.
 * 승인·반려는 누르면 바로 반영된다(저장하기와 따로). 반려는 사유를 적어야 '반려하기'가 켜진다.
 * 신청 요일을 화면에서 먼저 고치고 있었다면 승인하면 그 요일은 신청한 시간으로 바뀐다는 회색 안내를 보인다.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import {
  applyRequest, conflictingDays, requestDiff, shiftText, WEEKDAY, weekTotalText, type Week,
} from '../../../work/scheduleEdit';
import type { PendingRequest, ReviewState } from '../../../hooks/useScheduleEdit';
import type { ScheduleWriteErrorCode } from '../../../services/schedule';

const NOTE_MAX = 500;

/** '오늘'·'어제'·'n일 전' */
export function agoText(iso: string, nowMs = Date.now()): string {
  const day = (ms: number) => Math.floor((ms + 9 * 3_600_000) / 86_400_000);
  const days = day(nowMs) - day(Date.parse(iso));
  return days <= 0 ? '오늘' : days === 1 ? '어제' : `${days}일 전`;
}

const FAILED_TEXT: Partial<Record<ScheduleWriteErrorCode, string>> = {
  SCHEDULE_OWNER_REQUIRED: '점장 본인 신청은 사장님만 확인할 수 있어요',
  SCHEDULE_REQUEST_ALREADY_REVIEWED: '이미 처리된 신청이에요',
  SCHEDULE_REVIEW_FORBIDDEN: '처리할 수 없는 신청이에요. 목록을 다시 확인해 주세요',
  SCHEDULE_EMPLOYEE_INACTIVE: '퇴사한 직원의 신청이라 승인할 수 없어요. 반려해 주세요',
  SCHEDULE_INVALID_DAYS: '시간을 알 수 없는 요일이 있어 승인할 수 없어요. 반려한 뒤 다시 신청받아 주세요',
  SCHEDULE_NOT_READY: '지금은 처리할 수 없어요. 잠시 후 다시 시도해 주세요',
};

export function reviewMessage(state: ReviewState, name: string): string | null {
  if (!state) return null;
  if (state.kind === 'saving') return '처리하고 있어요';
  if (state.kind === 'approved') return `${name}님의 근무표를 신청대로 바꿨어요`;
  if (state.kind === 'rejected') return '반려했어요';
  if (state.kind === 'unknown') return '처리됐는지 확인하지 못했어요. 목록을 다시 불러와 확인해 주세요';
  const code = state.result?.status === 'rejected' ? state.result.code : null;
  return (code && FAILED_TEXT[code]) || '처리하지 못했어요. 잠시 후 다시 시도해 주세요';
}

interface Props {
  request: PendingRequest;
  base: Week;
  draft: Week;
  review: ReviewState;
  locked: boolean;
  onReview: (approve: boolean, note: string) => void;
  /** 사람 시트 안에서는 이름 줄을 감춘다 */
  showName?: boolean;
  roleLabel?: string;
}

export function RequestReview({ request, base, draft, review, locked, onReview, showName = true, roleLabel }: Props) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const rows = requestDiff(base, request.days);
  const conflicts = conflictingDays(base, draft, request.days);
  const after = applyRequest(base, request.days);
  const mine = review?.id === request.id;
  const message = mine ? reviewMessage(review, request.employee_name) : null;
  const disabled = locked || (mine && review?.kind !== 'failed');
  const canReject = !!note.trim() && !disabled;
  return <View style={s.root} testID={`schedule-request-${request.id}`}>
    {showName && <View style={s.head}>
      <Text style={s.name}>{request.employee_name || '이름 없는 직원'}</Text>
      {!!roleLabel && <Text style={s.chip}>{roleLabel}</Text>}
      <Text style={s.ago}>{agoText(request.requested_at)}</Text>
    </View>}
    {rows.length ? rows.map(row => <View key={row.day} style={s.cmp}>
      <Text style={s.day}>{WEEKDAY[row.day]}</Text>
      <View style={s.values}>
        <NumericText style={[s.before, !row.before && s.offText]}>{shiftText(row.before)}</NumericText>
        <Text style={s.arrow}>→</Text>
        <NumericText style={[s.after, !row.after && s.offText]}>{shiftText(row.after)}</NumericText>
      </View>
    </View>) : <Text style={s.sameText}>지금 근무표와 같은 신청이에요</Text>}
    <Text style={s.total}>한 주 <NumericText style={s.totalStrong}>{weekTotalText(base)}</NumericText> → <NumericText style={s.totalStrong}>{weekTotalText(after)}</NumericText></Text>
    {conflicts.length > 0 && <View style={s.note}>
      <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} />
      <Text style={s.noteText}>승인하면 고치던 {conflicts.map(day => WEEKDAY[day]).join('·')}요일 시간은 신청한 시간으로 바뀌어요</Text>
    </View>}
    {rejecting ? <>
      <Text style={s.label}>반려 사유</Text>
      <TextInput accessibilityLabel="반려 사유" value={note} onChangeText={setNote} multiline maxLength={NOTE_MAX} editable={!disabled}
        placeholder="예: 토요일은 오후 인원이 모자라요. 따로 이야기해요" placeholderTextColor={Colors.gray400} style={s.input} testID="schedule-reject-note" />
      <View style={s.buttons}>
        <Pressable accessibilityRole="button" disabled={disabled} onPress={() => { setRejecting(false); setNote(''); }} style={[s.button, s.secondary]}>
          <Text style={s.secondaryText}>그만두기</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canReject }} disabled={!canReject}
          onPress={() => onReview(false, note)} style={[s.button, canReject ? s.primary : s.off]} testID="schedule-reject-confirm">
          <Text style={canReject ? s.primaryText : s.offButtonText}>반려하기</Text>
        </Pressable>
      </View>
    </> : <View style={s.buttons}>
      <Pressable accessibilityRole="button" disabled={disabled} onPress={() => { setRejecting(true); setNote(''); }} style={[s.button, s.secondary]} testID="schedule-reject">
        <Text style={s.secondaryText}>반려</Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={disabled} onPress={() => onReview(true, '')} style={[s.button, s.primary, disabled && s.dim]} testID="schedule-approve">
        <Text style={s.primaryText}>승인</Text>
      </Pressable>
    </View>}
    {!!message && <Text accessibilityLiveRegion="polite" style={s.result}>{message}</Text>}
  </View>;
}

const s = StyleSheet.create({
  root: { paddingVertical: 14, gap: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  name: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black },
  chip: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, color: Colors.gray600, backgroundColor: Colors.gray100, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  ago: { marginLeft: 'auto', fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  cmp: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.hairline },
  day: { width: 28, fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  values: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  before: { fontFamily: Fonts.geistMedium, fontSize: Type.md, color: Colors.gray400, textDecorationLine: 'line-through' },
  after: { fontFamily: Fonts.geistSemiBold, fontSize: Type.md, color: Colors.action },
  offText: { fontFamily: Fonts.wantedMedium },
  arrow: { fontSize: Type.sm, color: Colors.gray400 },
  sameText: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, paddingVertical: 10 },
  total: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, marginTop: 6 },
  totalStrong: { fontFamily: Fonts.geistSemiBold, color: Colors.gray700 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: Colors.gray100, borderRadius: 14, padding: 12, marginTop: 10 },
  noteText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray600 },
  label: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.black, marginTop: 14, marginBottom: 6 },
  input: { minHeight: 72, borderRadius: 14, backgroundColor: Colors.gray100, paddingHorizontal: 14, paddingVertical: 12, fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.black, textAlignVertical: 'top' },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 12 },
  button: { flex: 1, minHeight: 48, borderRadius: Radius.field, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.white },
  off: { backgroundColor: Colors.gray200 },
  offButtonText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray400 },
  dim: { opacity: 0.5 },
  result: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.action, marginTop: 8 },
});
