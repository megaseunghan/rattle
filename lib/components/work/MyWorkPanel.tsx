import { useCallback, useEffect, useState } from 'react';
import { AppState, View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { AppIcon } from '../../icons/AppIcon';
import { Illustration, IllustrationName } from '../../icons/Illustration';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../../constants/colors';
import { Spacing } from '../../../constants/designTokens';
import { useAuth } from '../../contexts/AuthContext';
import { useEmployees } from '../../hooks/useEmployees';
import { useSchedule } from '../../hooks/useSchedule';
import { resolveSelfEmployee } from '../../utils/resolveSelfEmployee';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { NumericText } from '../ui/NumericText';
import { EmployeeSchedule } from '../../../types';
import { shiftRangeText } from '../../utils/overnightShift';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DISPLAY_DAYS = [1, 2, 3, 4, 5, 6, 0];
const kstDay = () => new Date(Date.now() + 9 * 60 * 60 * 1000).getUTCDay();
function scheduleLabel(row: EmployeeSchedule | undefined): string {
  if (!row) return '미설정';
  if (!row.is_working) return '휴무';
  if (!row.start_time || !row.end_time) return '시간 미설정';
  return shiftRangeText(row.start_time, row.end_time);
}
function MenuRow({ illustration, label, onPress, withBorder }: {
  illustration: IllustrationName; label: string; onPress: () => void; withBorder?: boolean;
}) {
  return <TouchableOpacity style={[styles.menuRow, withBorder && styles.rowBorder]} onPress={onPress}
    activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={label}>
    <Illustration name={illustration} size={32} />
    <Text style={styles.menuLabel}>{label}</Text>
    <AppIcon name="chevron-forward" size={16} color={Colors.gray500} />
  </TouchableOpacity>;
}

function ScheduleSummary({ employeeId }: { employeeId: string }) {
  const { schedule, loading, refetch } = useSchedule(employeeId);
  const [expanded, setExpanded] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [today, setToday] = useState(kstDay);
  useFocusEffect(useCallback(() => {
    let current = true;
    void refetch().then(() => { if (current) { setReady(true); setFailed(false); } })
      .catch(() => { if (current) { setReady(true); setFailed(true); } });
    return () => { current = false; };
  }, [refetch]));
  useEffect(() => {
    const update = () => setToday(kstDay());
    const timer = setInterval(update, 60_000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, []);
  async function retry() {
    if (loading) return;
    setReady(false);
    try { await refetch(); setFailed(false); }
    catch { setFailed(true); }
    finally { setReady(true); }
  }
  const todaySchedule = schedule.find(row => row.day_of_week === today);
  const todayText = todaySchedule && !todaySchedule.is_working ? '오늘은 쉬는 날이에요' : scheduleLabel(todaySchedule);
  return <View style={styles.scheduleSection}>
    <Text style={styles.sectionTitle}>근무 일정</Text>
    {!ready || loading ? <SkeletonGroup label="스케줄 불러오는 중" style={styles.summary}>
      <View style={styles.summaryText}><Skeleton width="40%" height={12} radius={6} /><Skeleton width="62%" height={20} /></View>
    </SkeletonGroup>
      : failed ? <View style={styles.status}>
        <Text style={styles.note}>스케줄을 불러오지 못했어요</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="스케줄 다시 불러오기" onPress={() => { void retry(); }} style={styles.textAction}>
          <Text style={styles.actionText}>다시 불러오기</Text>
        </TouchableOpacity>
      </View>
        : <>
          {schedule.length === 0 && <Text style={styles.note}>등록된 스케줄이 없어요. 요일을 눌러 설정해주세요.</Text>}
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }}
            accessibilityLabel={`오늘 근무 ${WEEKDAYS[today]}요일 ${todayText}, 이번 주 ${expanded ? '접기' : '펼치기'}`}
            onPress={() => setExpanded(value => !value)} style={styles.summary} activeOpacity={0.7}>
            <View style={styles.summaryText}>
              <Text style={styles.note}>오늘 근무 · {WEEKDAYS[today]}요일</Text>
              <NumericText style={[styles.summaryTime, !todaySchedule?.is_working && styles.summaryOff]}>{todayText}</NumericText>
            </View>
            <AppIcon name={expanded ? 'chevron-down' : 'chevron-forward'} size={18} color={Colors.gray500} />
          </TouchableOpacity>
          {expanded && <View style={styles.week} testID="mypage-weekly-schedule">
            {DISPLAY_DAYS.map(day => {
              const row = schedule.find(item => item.day_of_week === day);
              const label = scheduleLabel(row);
              return <TouchableOpacity key={day} style={styles.scheduleRow} activeOpacity={0.7}
                accessibilityRole="button" accessibilityLabel={`${WEEKDAYS[day]}요일 ${label} 수정`}
                onPress={() => router.push({ pathname: '/mypage/schedule', params: { day: String(day) } })}>
                <Text style={[styles.scheduleDay, day === today && styles.today]}>{WEEKDAYS[day]}요일</Text>
                {day === today && <Text style={styles.todayLabel}>오늘</Text>}
                <NumericText style={[styles.scheduleTime, !row?.is_working && styles.note]}>{label}</NumericText>
                <AppIcon name="chevron-forward" size={14} color={Colors.gray500} />
              </TouchableOpacity>;
            })}
          </View>}
        </>}
  </View>;
}

/** 하단 '내 근무' 탭(DESIGN.md 2026-11-30). 이번 단계는 예전 마이페이지의 근무 일정·근태·급여 명세·요청함을 그대로 옮긴다.
 *  이름·역할·계정·로그아웃은 더보기 탭에 있다. 새 한 장 화면은 다음 단계. */
export function MyWorkPanel() {
  const { user, store, realRole, canManageStore, devPreviewMode, devPreviewEmployeeId } = useAuth();
  const { employees, refetch: refetchEmployees } = useEmployees();
  const isPreviewing = realRole === 'admin' && devPreviewMode !== 'self';
  const myEmployee = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId);
  useEffect(() => { void refetchEmployees().catch(() => {}); }, [refetchEmployees]);
  const scope = `${user?.id}:${store?.id}:${myEmployee?.id}:${devPreviewMode}:${devPreviewEmployeeId}`;
  const hasMenu = !!myEmployee || canManageStore;
  return <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} testID="my-work">
    {isPreviewing && <View style={styles.previewBanner}>
      <AppIcon name="eye-outline" size={16} color={Colors.warningStroke} />
      <Text style={styles.previewBannerText}>{myEmployee ? `${myEmployee.name}님 화면을 미리 보는 중이에요` : '오른쪽 아래 테스트 보기 버튼에서 직원을 선택해주세요'}</Text>
    </View>}
    {myEmployee && <ScheduleSummary key={scope} employeeId={myEmployee.id} />}
    {hasMenu ? <View>
      <Text style={styles.sectionTitle}>{myEmployee ? '내 근무' : '매장 근무'}</Text>
      {myEmployee && <MenuRow illustration="work-time" label="근태 확인" onPress={() => router.push('/attendance/my-qr')} />}
      {myEmployee && <MenuRow illustration="payroll" label="급여 명세서" withBorder onPress={() => router.push('/mypage/payslip')} />}
      {canManageStore && <MenuRow illustration="review-pending" label="요청함 (스케줄)" withBorder={!!myEmployee} onPress={() => router.push('/mypage/requests')} />}
    </View> : <Text style={styles.note}>연결된 직원 정보가 없어요. 매장 관리자에게 합류 승인을 요청해 주세요.</Text>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { padding: Spacing.screenX, paddingBottom: 40, gap: 24 },
  sectionTitle: { fontSize: 12, color: Colors.gray500, marginBottom: 10 },
  note: { fontSize: 12, color: Colors.gray500, lineHeight: 19 },
  previewBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.warningBg, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  previewBannerText: { flex: 1, fontSize: 12, fontWeight: '500', color: Colors.warningStroke },
  scheduleSection: { paddingBottom: 4 },
  summary: { minHeight: 90, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4, paddingTop: 10, paddingBottom: 20 },
  summaryText: { flex: 1, minWidth: 0, gap: 8 },
  summaryTime: { fontSize: 20, fontWeight: '500', color: Colors.black },
  summaryOff: { fontSize: 19, fontWeight: '600' },
  week: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder, paddingVertical: 8, paddingHorizontal: 4 },
  scheduleRow: { minHeight: 47, flexDirection: 'row', alignItems: 'center', gap: 8 },
  scheduleDay: { fontSize: 13, color: Colors.gray600 },
  today: { color: Colors.action },
  todayLabel: { fontSize: 10, color: Colors.action },
  scheduleTime: { flex: 1, textAlign: 'right', fontSize: 15, fontWeight: '500', color: Colors.black },
  status: { minHeight: 90, justifyContent: 'center', gap: 4 },
  textAction: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  actionText: { color: Colors.action, fontSize: 13 },
  menuRow: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  menuLabel: { flex: 1, fontSize: 14, fontWeight: '500', color: Colors.black },
});
