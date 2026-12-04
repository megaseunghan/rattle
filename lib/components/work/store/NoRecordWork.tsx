/**
 * 직원 기록이 없는 사장·점장의 '내 근무'(2026-12-04 확정 시안 ⑧): 안내 + '홈 근무표 보기' + 근무 관리 바로가기.
 * 매장 전체 출근 상태·사람 하루 기록·한 주 기록은 홈 근무표로 옮겼다. 정정 요청은 홈 알림과 같은 승인·반려 시트를 연다.
 */
import { useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { useTabPager } from '../../../contexts/TabPagerContext';
import { usePendingScheduleRequestCount } from '../../../hooks/usePendingScheduleRequestCount';
import { openSection } from '../../../navigation/sections';
import { useCorrectionInbox } from './CorrectionInbox';

interface ShortcutRow { key: string; label: string; badge: string | null; hint: string; onPress: () => void }

export function NoRecordWork({ active }: { active: boolean }) {
  const { goToTab } = useTabPager();
  const scheduleRequests = usePendingScheduleRequestCount(active);
  const corrections = useCorrectionInbox(active);
  const { refetch: refetchCorrections } = corrections;
  const { refetch: refetchRequests } = scheduleRequests;
  useFocusEffect(useCallback(() => {
    if (!active) return;
    void refetchCorrections();
    void refetchRequests().catch(() => undefined);
  }, [active, refetchCorrections, refetchRequests]));
  const rows: ShortcutRow[] = [
    { key: 'schedule', label: '근무표 편집', badge: scheduleRequests.count ? `신청 ${scheduleRequests.count}건` : null,
      hint: '직원 근무표를 고치고 스케줄 변경 신청을 확인해요', onPress: () => router.push('/schedule-edit') },
    { key: 'corrections', label: '출퇴근 정정 요청', badge: corrections.failed ? '불러오지 못했어요' : corrections.count ? `${corrections.count}건` : null,
      hint: corrections.failed ? '정정 요청을 다시 불러와요' : '정정 요청을 확인하고 승인하거나 반려해요',
      onPress: corrections.failed ? () => { void refetchCorrections(); } : corrections.open },
    { key: 'payroll', label: '인건비', badge: null, hint: '인건비 화면을 열어요', onPress: () => openSection('payroll') },
    { key: 'scanner', label: '매장폰', badge: null, hint: '출퇴근 QR을 읽는 매장폰을 연결해요', onPress: () => router.push('/settings/scanner-pairing') },
  ];
  return <View style={s.stack} testID="my-work-no-record">
    <View style={[s.card, s.intro]}>
      <AppIcon name="time-outline" size={28} color={Colors.gray400} accessible={false} />
      <Text style={s.title} accessibilityRole="header">등록된 내 근무가 없어요</Text>
      <Text style={s.note}>매장 사람들의 오늘 근무와 출근 상태는 홈 근무표에서 볼 수 있어요</Text>
      <Pressable accessibilityRole="button" onPress={() => goToTab('home')} style={({ pressed }) => [s.homeButton, pressed && s.pressed]}>
        <Text style={s.homeText}>홈 근무표 보기</Text>
        <AppIcon name="chevron-forward" size={16} color={Colors.action} accessible={false} />
      </Pressable>
    </View>
    <View style={[s.card, s.list]}>
      <Text style={s.listTitle} accessibilityRole="header">근무 관리</Text>
      {rows.map((row, index) => <Pressable key={row.key} accessibilityRole="button" accessibilityLabel={row.badge ? `${row.label}, ${row.badge}` : row.label}
        accessibilityHint={row.hint} onPress={row.onPress} style={({ pressed }) => [s.row, index > 0 && s.border, pressed && s.pressed]}>
        <Text style={s.label}>{row.label}</Text>
        {!!row.badge && <Text style={s.badge}>{row.badge}</Text>}
        <AppIcon name="chevron-forward" size={18} color={Colors.gray400} accessible={false} />
      </Pressable>)}
    </View>
    {corrections.sheet}
  </View>;
}

const s = StyleSheet.create({
  stack: { gap: 14 },
  card: { ...CardStyle },
  intro: { padding: 22, alignItems: 'center', gap: 6 },
  title: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black, marginTop: 4 },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, textAlign: 'center' },
  homeButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 12 },
  homeText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  list: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 4 },
  listTitle: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.gray500, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52 },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  label: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.black },
  badge: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action },
  pressed: { opacity: 0.6 },
});
