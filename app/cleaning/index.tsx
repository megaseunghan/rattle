/**
 * S11 청소 체크리스트 (확정 2026-12-03): 오픈 | 마감 | 요일별(오늘) 글자 탭, 진행 'n / m 완료'와 막대, 64pt 줄에 체크한 사람·시각.
 * 파트타이머는 체크만 한다('편집' 없음, 권한 표 ④).
 */
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { AppIcon } from '../../lib/icons/AppIcon';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { resolveSelfEmployee } from '../../lib/utils/resolveSelfEmployee';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useCleaningChecklist } from '../../lib/hooks/useCleaningChecklist';
import { getErrorMessage } from '../../lib/utils/error';
import { AppBar } from '../../lib/components/ui';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { GrayNotice } from '../../lib/components/notifications/GrayNotice';
import { SEGMENT_TITLES, TextTabs, useCanEditChecklist, WEEKDAY_LABELS } from '../../lib/components/cleaning/cleaningUi';
import type { CleaningItem, CleaningLog, CleaningSegment } from '../../types';

function formatCheckedTime(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export default function CleaningScreen() {
  const { store, user, devPreviewEmployeeId } = useAuth();
  const canEdit = useCanEditChecklist();
  const { employees, refetch: refetchEmployees } = useEmployees();
  const { items, logs, loading, error, itemsReady, checkingId, refetch, toggle } = useCleaningChecklist();
  const params = useLocalSearchParams<{ segment?: string }>();
  const [segment, setSegment] = useState<CleaningSegment>(params.segment === 'close' || params.segment === 'weekday' ? params.segment : 'open');
  const [toggleError, setToggleError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => { void refetch(); refetchEmployees(); }, [refetch, refetchEmployees]));

  const myName = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId)?.name ?? user?.email ?? '나';
  const todayWeekday = new Date().getDay();
  const tabs = [
    { key: 'open' as const, label: '오픈' }, { key: 'close' as const, label: '마감' },
    { key: 'weekday' as const, label: `요일별 · ${WEEKDAY_LABELS[todayWeekday]}` },
  ];
  const segmentItems = useMemo(() => items
    .filter(item => item.segment === segment && (segment !== 'weekday' || item.weekday === todayWeekday))
    .sort((a, b) => a.sort_order - b.sort_order), [items, segment, todayWeekday]);
  const logByItem = useMemo(() => new Map(logs.map(entry => [entry.item_id, entry])), [logs]);
  const done = segmentItems.filter(item => logByItem.has(item.id)).length;
  const sectionTitle = segment === 'weekday' ? `${WEEKDAY_LABELS[todayWeekday]}요일 할 일` : SEGMENT_TITLES[segment];

  function check(item: CleaningItem) {
    setToggleError(null);
    void toggle(item, myName).catch(e => setToggleError(getErrorMessage(e, '체크 결과를 확인하지 못했어요. 다시 불러와 주세요.')));
  }

  let body: React.ReactNode;
  if (!store) body = <GrayNotice text="매장을 선택해 주세요." />;
  else if (error && !itemsReady) body = <GrayNotice text={error} action="다시 시도" onPress={() => { void refetch(); }} />;
  else if (loading || !itemsReady) body = <ChecklistSkeleton />;
  else if (segmentItems.length === 0) body = <View style={styles.card}><View style={styles.empty}>
    <View style={styles.emptyIcon}><AppIcon name="checkmark-done-outline" size={26} color={Colors.gray500} accessible={false} /></View>
    <Text style={styles.emptyTitle}>아직 체크 항목이 없어요</Text>
    <Text style={styles.emptyBody}>{canEdit ? '「편집」에서 매일 할 일을 넣어 두면 여기서 체크해요.' : '관리자나 직원이 항목을 넣으면 여기서 체크해요.'}</Text>
    {canEdit && <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/cleaning/edit', params: { segment } })}
      style={({ pressed }) => [styles.emptyButton, pressed && styles.pressed]}><Text style={styles.emptyButtonText}>항목 넣으러 가기</Text></Pressable>}
  </View></View>;
  else body = <>
    <View style={[styles.card, styles.progress]} accessible accessibilityRole="progressbar" accessibilityLabel={`${sectionTitle} 진행`}
      accessibilityValue={{ min: 0, max: segmentItems.length, now: done, text: `${segmentItems.length}개 중 ${done}개 완료` }}>
      <View style={styles.progressHead}>
        <Text style={styles.progressTitle}>{sectionTitle}</Text>
        <Text style={styles.progressCount}><Text style={styles.progressDone}>{done}</Text> / {segmentItems.length} 완료</Text>
      </View>
      <View style={styles.bar}><View style={[styles.barFill, { width: `${Math.round(done / segmentItems.length * 100)}%` }]} /></View>
    </View>
    {(error || toggleError) && <GrayNotice text={toggleError ?? error!} action="다시 불러오기" onPress={() => { setToggleError(null); void refetch(); }} />}
    <View style={styles.card}>
      {segmentItems.map((item, index) => <CheckRow key={item.id} item={item} log={logByItem.get(item.id)} first={index === 0}
        busy={checkingId === item.id} disabled={checkingId !== null} onPress={() => check(item)} />)}
    </View>
    <Text style={styles.foot}>체크하면 매장 사람 모두에게 같이 보여요.</Text>
  </>;

  const editButton = canEdit ? <Pressable onPress={() => router.push({ pathname: '/cleaning/edit', params: { segment } })} accessibilityRole="button"
    accessibilityLabel="체크리스트 편집" style={({ pressed }) => [styles.edit, pressed && styles.pressed]}>
    <Text style={styles.editText}>편집</Text>
  </Pressable> : undefined;

  return <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
    <AppBar title="청소 체크리스트" onBack={() => router.back()} rightSlot={editButton} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <TextTabs tabs={tabs} value={segment} onChange={key => { setSegment(key); setToggleError(null); }} />
      {body}
    </ScrollView>
  </SafeAreaView>;
}

function CheckRow({ item, log, first, busy, disabled, onPress }: {
  item: CleaningItem; log: CleaningLog | undefined; first: boolean; busy: boolean; disabled: boolean; onPress: () => void;
}) {
  const checked = !!log;
  const who = log ? `${log.checked_by_name} · ${formatCheckedTime(log.checked_at)}` : null;
  return <Pressable testID={`cleaning-row-${item.id}`} onPress={onPress} disabled={disabled}
    accessibilityRole="checkbox" accessibilityLabel={who ? `${item.title}, ${who} 체크` : item.title}
    accessibilityState={{ checked, disabled, busy }} style={({ pressed }) => [styles.row, !first && styles.rowBorder, pressed && styles.rowPressed]}>
    <View style={[styles.box, checked && styles.boxChecked]}>
      {busy ? <ActivityIndicator size="small" color={checked ? Colors.white : Colors.action} />
        : checked && <AppIcon name="checkmark" size={16} color={Colors.white} accessible={false} />}
    </View>
    <View style={styles.rowText}>
      <Text style={[styles.rowTitle, checked && styles.rowTitleDone]}>{item.title}</Text>
      {who && <Text style={styles.rowWho}>{who}</Text>}
    </View>
  </Pressable>;
}

function ChecklistSkeleton() {
  return <SkeletonGroup label="체크리스트 불러오는 중" style={styles.skeleton}>
    <View style={[styles.card, styles.progress]}><Skeleton width="40%" height={15} /><Skeleton height={8} radius={4} /></View>
    <View style={styles.card}>{[0, 1, 2, 3].map(i => <View key={i} style={[styles.row, i > 0 && styles.rowBorder]}>
      <Skeleton width={26} height={26} radius={8} /><Skeleton width={i % 2 ? '44%' : '62%'} height={16} />
    </View>)}</View>
  </SkeletonGroup>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 4, paddingBottom: 40, gap: 12 },
  edit: { minHeight: 44, minWidth: 44, paddingLeft: 12, justifyContent: 'center' },
  editText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  card: { backgroundColor: Colors.white, borderRadius: 20, overflow: 'hidden' },
  progress: { paddingHorizontal: 20, paddingVertical: 16, gap: 10 },
  progressHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  progressTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  progressCount: { fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.gray500, fontVariant: ['tabular-nums'] },
  progressDone: { fontFamily: Fonts.wantedBold, color: Colors.black },
  bar: { height: 8, borderRadius: 4, backgroundColor: Colors.gray100, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: Colors.action },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64, paddingVertical: 10, paddingLeft: 18, paddingRight: 16 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  rowPressed: { backgroundColor: Colors.gray50 },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: Colors.gray300, alignItems: 'center', justifyContent: 'center' },
  boxChecked: { backgroundColor: Colors.action, borderColor: Colors.action },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontFamily: Fonts.wantedMedium, fontSize: 16, lineHeight: 22, color: Colors.black },
  rowTitleDone: { color: Colors.gray500 },
  rowWho: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 18, color: Colors.gray500, marginTop: 2, fontVariant: ['tabular-nums'] },
  foot: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, textAlign: 'center' },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 40, paddingHorizontal: 24 },
  emptyIcon: { width: 56, height: 56, borderRadius: 18, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.black },
  emptyBody: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray500, textAlign: 'center' },
  emptyButton: { minHeight: 48, borderRadius: 14, backgroundColor: Colors.action, paddingHorizontal: 20, justifyContent: 'center', marginTop: 6 },
  emptyButtonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.white },
  skeleton: { gap: 12 },
  pressed: { opacity: 0.65 },
});
