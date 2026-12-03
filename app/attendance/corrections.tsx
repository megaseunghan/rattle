/**
 * S51 출퇴근 정정 요청 내역(시안 ATT v1): 확인 기다리는 요청 → 지난 요청.
 * 한 건은 '원래 → 요청 시각', '내 사유'·'답변' 이름표, 상태 표시 하나. 새로고침은 아래로 당기기, 취소는 가운데 확인 창.
 */
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Type } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useAttendanceCorrections } from '../../lib/hooks/useAttendanceCorrections';
import { resolveSelfEmployee } from '../../lib/utils/resolveSelfEmployee';
import { AppBar } from '../../lib/components/ui';
import { NumericText } from '../../lib/components/ui/NumericText';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { ConfirmDialog } from '../../lib/components/attendance/ConfirmDialog';
import { cancelMessage, correctionHistoryView, type CorrectionHistoryView } from '../../lib/work/correctionHistory';

const OUTCOME_TEXT: Record<string, string> = {
  saving: '요청을 취소하고 있어요',
  unknown: '취소됐는지 확인하지 못했어요. 아래로 당겨 다시 확인해 주세요',
  cancelled: '정정 요청을 취소했어요',
  failed: '취소하지 못했어요. 잠시 후 다시 눌러 주세요',
};

export default function AttendanceCorrectionsScreen() {
  const { user, devPreviewEmployeeId, devPreviewMode } = useAuth();
  const { employees } = useEmployees();
  const employee = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId);
  const state = useAttendanceCorrections(employee?.id);
  const [confirm, setConfirm] = useState<CorrectionHistoryView | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const locked = ['saving', 'unknown'].includes(state.outcome);
  const nowMs = Date.now();
  const views = state.rows.map(row => correctionHistoryView(row, nowMs));
  const pending = views.filter(view => view.status === 'pending');
  const past = views.filter(view => view.status !== 'pending');
  const canCancel = devPreviewMode === 'self' && !locked;
  async function refresh() {
    setRefreshing(true);
    try { await state.refetch(); } finally { setRefreshing(false); }
  }

  function content() {
    if (state.loading) return <SkeletonGroup label="정정 요청 기록 불러오는 중" style={s.card}>
      {[0, 1, 2].map(i => <View key={i} style={s.item}><Skeleton width="46%" height={16} /><Skeleton width="38%" height={18} /><Skeleton width="70%" height={13} radius={6} /></View>)}
    </SkeletonGroup>;
    if (state.error) return <View style={[s.card, s.pad]}>
      <Text style={s.plain}>정정 요청 기록을 불러오지 못했어요</Text>
      <Pressable accessibilityRole="button" style={s.retry} onPress={() => { void state.refetch(); }}><Text style={s.link}>다시 불러오기</Text></Pressable>
    </View>;
    if (!views.length) return <View style={[s.card, s.empty]}>
      <Text style={s.emptyTitle}>아직 정정 요청한 기록이 없어요</Text>
      <Text style={s.emptyText}>기록을 고치려면 내 근무 달력에서 날짜를 눌러 주세요</Text>
    </View>;
    return <>
      {pending.length > 0 && <View style={s.card}>
        <View style={s.head}><Text style={s.headTitle}>확인 기다리는 요청</Text><NumericText style={s.count}>{pending.length}건</NumericText></View>
        {pending.map((view, index) => <Item key={view.id} view={view} first={index === 0} canCancel={canCancel} onCancel={() => setConfirm(view)} />)}
      </View>}
      {past.length > 0 && <View style={s.card}>
        <View style={s.head}><Text style={s.headTitle}>지난 요청</Text></View>
        {past.map((view, index) => <Item key={view.id} view={view} first={index === 0} canCancel={false} onCancel={() => undefined} />)}
      </View>}
    </>;
  }

  return <SafeAreaView style={s.root} edges={['top', 'left', 'right']}>
    <AppBar title="출퇴근 정정 요청 내역" onBack={() => router.back()} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} />}>
      {content()}
      {!!state.outcome && !!OUTCOME_TEXT[state.outcome] && <Text accessibilityLiveRegion="polite"
        style={[s.outcome, state.outcome === 'cancelled' && s.outcomeOk, state.outcome === 'failed' && s.outcomeBad]}>{OUTCOME_TEXT[state.outcome]}</Text>}
    </ScrollView>
    <ConfirmDialog visible={!!confirm && !locked} title="정정 요청을 취소할까요?" message={confirm ? cancelMessage(confirm) : ''}
      confirmLabel="요청 취소하기" onClose={() => setConfirm(null)}
      onConfirm={() => { const id = confirm?.id; setConfirm(null); if (id) void state.cancel(id); }} />
  </SafeAreaView>;
}

function Item({ view, first, canCancel, onCancel }: { view: CorrectionHistoryView; first: boolean; canCancel: boolean; onCancel: () => void }) {
  const tone = view.status === 'pending' ? s.chipBlue : view.status === 'approved' ? s.chipGreen : null;
  const toneText = view.status === 'pending' ? s.chipBlueText : view.status === 'approved' ? s.chipGreenText : null;
  return <View style={[s.item, !first && s.divider]} testID={`correction-item-${view.id}`}>
    <View style={s.itemHead}>
      <Text style={s.itemTitle}>{view.heading}</Text>
      <View style={[s.chip, tone]}><Text style={[s.chipText, toneText]}>{view.statusLabel}</Text></View>
    </View>
    <View style={s.line}>
      {view.before && <NumericText style={view.after ? s.struck : s.time} accessibilityLabel={view.after ? `원래 ${view.before}` : undefined}>{view.before}</NumericText>}
      {view.before && view.after && <Text style={s.arrow}>→</Text>}
      {view.after && <NumericText style={s.time}>{view.after}</NumericText>}
      {view.caption && <Text style={s.caption}>{view.caption}</Text>}
    </View>
    <View style={s.dl}>
      <View style={s.dlRow}><Text style={s.dt}>내 사유</Text><Text style={s.dd}>{view.reason}</Text></View>
      {view.reply && <View style={s.dlRow}><Text style={s.dt}>답변</Text><Text style={s.dd}>{view.reply}</Text></View>}
    </View>
    <View style={s.foot}>
      <Text style={s.when}>{view.requestedAt}</Text>
      {view.cancellable && canCancel && <Pressable accessibilityRole="button" accessibilityLabel={`${view.heading} 요청 취소`} style={s.cancel} onPress={onCancel}>
        <Text style={s.cancelText}>요청 취소</Text>
      </Pressable>}
    </View>
  </View>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.homeCanvas },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40, gap: 12 },
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingVertical: 6 },
  pad: { paddingHorizontal: 20, paddingVertical: 18 },
  plain: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray600 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action },
  empty: { paddingVertical: 36, paddingHorizontal: 20, alignItems: 'center', gap: 4 },
  emptyTitle: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, color: Colors.gray600, textAlign: 'center' },
  emptyText: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500, textAlign: 'center' },
  head: { flexDirection: 'row', alignItems: 'baseline', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
  headTitle: { flex: 1, fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  count: { fontSize: Type.sm, color: Colors.gray500 },
  item: { paddingHorizontal: 20, paddingVertical: 14, gap: 6 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemTitle: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  chip: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, backgroundColor: Colors.gray100 },
  chipText: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, color: Colors.gray600 },
  chipBlue: { backgroundColor: Colors.bg },
  chipBlueText: { color: Colors.action },
  chipGreen: { backgroundColor: Colors.positiveBg },
  chipGreenText: { color: Colors.positive },
  line: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 },
  struck: { fontSize: 16, color: Colors.gray400, textDecorationLine: 'line-through' },
  time: { fontSize: 16, fontWeight: '600', color: Colors.black },
  arrow: { fontSize: 16, color: Colors.gray400 },
  caption: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  dl: { gap: 4, marginTop: 2 },
  dlRow: { flexDirection: 'row', gap: 10 },
  dt: { width: 48, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500 },
  dd: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray700 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 },
  when: { fontFamily: Fonts.wantedRegular, fontSize: 12.5, color: Colors.gray400 },
  cancel: { minHeight: 44, justifyContent: 'center', paddingLeft: 12 },
  cancelText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  outcome: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.gray600, textAlign: 'center' },
  outcomeOk: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  outcomeBad: { color: Colors.danger },
});
