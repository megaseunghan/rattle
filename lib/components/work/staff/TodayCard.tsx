/**
 * 직원 '내 근무' 오늘 칸(시안 WORK A안): '오늘 · 날짜' + 직책 칩 → 근무표 시각 → 출근 상태 줄 → 꽉 찬 파란 버튼 → 기존 QR 화면.
 * 기록을 불러오지 못해도 QR은 계속 열 수 있다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { attendanceTime } from '../../../hooks/attendanceTime';
import { Skeleton, SkeletonGroup } from '../../skeleton';
import { NumericText } from '../../ui/NumericText';
import { longDateText } from '../../../work/dates';
import { shiftRangeText } from '../../../utils/overnightShift';
import type { EmployeeSchedule } from '../../../../types';

interface Punch { punched_at: string }
export interface TodayCardProps {
  today: string;
  roleLabel: string;
  loading: boolean;
  error: boolean;
  start?: Punch;
  end?: Punch;
  schedule: EmployeeSchedule | null;
  scheduleError: boolean;
  onRetry: () => void;
}

export function TodayCard({ today, roleLabel, loading, error, start, end, schedule, scheduleError, onRetry }: TodayCardProps) {
  const working = !!start && !end;
  const done = !!start && !!end;
  const action = working ? '퇴근하기' : done ? '다시 출근하기' : '출근하기';
  const planned = schedule?.start_time && schedule.end_time ? shiftRangeText(schedule.start_time, schedule.end_time, '–') : scheduleError ? null : '정해진 근무가 없어요';
  return <View style={s.card} testID="my-work-today">
    <View style={s.top}>
      <Text style={s.date}>오늘 · {longDateText(today)}</Text>
      {!!roleLabel && <Text style={s.chip}>{roleLabel}</Text>}
    </View>
    {loading ? <SkeletonGroup label="오늘 근무 불러오는 중" style={s.skeleton}>
      <Skeleton width="62%" height={28} />
      <Skeleton width="40%" height={16} />
    </SkeletonGroup> : <>
      {planned === null ? <Text style={s.muted}>근무표를 불러오지 못했어요</Text>
        : <NumericText style={[s.planned, !schedule && s.plannedNone]} numberOfLines={1} adjustsFontSizeToFit>{planned}</NumericText>}
      {error ? <View style={s.statusRow}>
        <Text style={s.muted}>오늘 기록을 불러오지 못했어요</Text>
        <Pressable accessibilityRole="button" onPress={onRetry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View> : <View style={s.statusRow}>
        <NumericText style={s.status}>{start ? `${attendanceTime(start.punched_at)} 출근${end ? ` · ${attendanceTime(end.punched_at)} 퇴근` : ''}` : '아직 출근 전이에요'}</NumericText>
        {working && <Text style={[s.badge, s.badgeOn]}>근무 중</Text>}
        {done && <Text style={s.badge}>퇴근했어요</Text>}
      </View>}
    </>}
    <Pressable accessibilityRole="button" accessibilityHint="내 출퇴근 QR을 열어요" onPress={() => router.push('/attendance/my-qr')}
      style={({ pressed }) => [s.button, pressed && s.pressed]}>
      <AppIcon name="qr-code-outline" size={22} color={Colors.white} />
      <Text style={s.buttonText}>{error ? 'QR 열기' : action}</Text>
    </Pressable>
    {error && <Text style={s.hint}>QR은 그대로 쓸 수 있어요</Text>}
  </View>;
}

const s = StyleSheet.create({
  card: { ...CardStyle, padding: 20, gap: 10 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  date: { flexShrink: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray500 },
  chip: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.gray700, backgroundColor: Colors.gray100, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },
  skeleton: { gap: 10, paddingVertical: 4 },
  planned: { fontSize: 26, fontWeight: '700', lineHeight: 34, color: Colors.black },
  plannedNone: { fontSize: Type.lg, fontWeight: '600', color: Colors.gray600 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 32 },
  status: { flexShrink: 1, fontSize: Type.md, fontWeight: '600', color: Colors.black },
  muted: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  badge: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.gray600, backgroundColor: Colors.gray100, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5, overflow: 'hidden' },
  badgeOn: { color: Colors.positive, backgroundColor: Colors.positiveBg },
  retry: { minHeight: 44, justifyContent: 'center' },
  link: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.action },
  button: { marginTop: 6, minHeight: 52, borderRadius: Radius.xl, backgroundColor: Colors.action, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  buttonText: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.white },
  pressed: { opacity: 0.85 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center' },
});
