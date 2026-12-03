/**
 * S46 + S52 매장폰(시안 ATT v1 A안, RQ-30 확정 2026-12-03): 더보기 '매장폰' 한 화면.
 * 등록된 매장폰 목록(등록일·마지막 사용) + 회색 '해제'(가운데 확인 창) + '새 매장폰 등록하기'(아래 시트 등록 QR·남은 시간).
 * 사장·점장(본인 모드)만 쓴다. 메뉴 숨김과 별개로 서버 RLS·RPC가 다시 막는다.
 */
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Type } from '../../constants/designTokens';
import { useScannerPairing } from '../../lib/hooks/useScannerPairing';
import { useAttendanceScanners } from '../../lib/hooks/useAttendanceScanners';
import { AppBar } from '../../lib/components/ui';
import { TitledSheet } from '../../lib/components/ui/TitledSheet';
import { NumericText } from '../../lib/components/ui/NumericText';
import { AppIcon } from '../../lib/icons/AppIcon';
import { AttendanceQrCode } from '../../lib/components/AttendanceQrCode';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { ConfirmDialog } from '../../lib/components/attendance/ConfirmDialog';
import { scannerUsageText, remainingText } from '../../lib/work/scannerText';
import type { AttendanceScanner } from '../../types';

export default function ScannerPhonesScreen() {
  const list = useAttendanceScanners();
  const [registering, setRegistering] = useState(false);
  const [confirm, setConfirm] = useState<AttendanceScanner | null>(null);
  const { refetch } = list;
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  if (!list.allowed) return <SafeAreaView style={s.root} edges={['top', 'left', 'right']}>
    <AppBar title="매장폰" onBack={() => router.back()} />
    <ErrorMessage message="사장님이나 점장님에게 매장폰 등록을 요청해 주세요" />
  </SafeAreaView>;
  const nowMs = Date.now();
  // 목록을 새로 받지 못했으면 지금 매장 목록인지 확신할 수 없으므로 해제를 막는다.
  const busy = list.outcome === 'saving' || list.outcome === 'unknown' || list.error;

  function listCard() {
    if (list.loading) return <SkeletonGroup label="매장폰 목록 불러오는 중" style={s.card}>
      <View style={s.head}><Text style={s.headTitle}>등록된 매장폰</Text></View>
      {[0, 1].map(i => <View key={i} style={s.row}><Skeleton width={40} height={40} radius={12} />
        <View style={s.rowText}><Skeleton width="40%" height={15} /><Skeleton width="70%" height={12} radius={6} /></View></View>)}
    </SkeletonGroup>;
    if (list.error) return <View style={[s.card, s.pad]}>
      <Text style={s.plain}>매장폰 목록을 불러오지 못했어요</Text>
      <Pressable accessibilityRole="button" style={s.retry} onPress={() => { void list.refetch(); }}><Text style={s.link}>다시 불러오기</Text></Pressable>
    </View>;
    if (!list.rows.length) return <View style={[s.card, s.empty]}>
      <Text style={s.emptyTitle}>아직 등록한 매장폰이 없어요</Text>
      <Text style={s.emptyText}>매장에 두고 직원 QR을 찍을 휴대폰이나 태블릿을 등록해요</Text>
    </View>;
    return <View style={s.card}>
      <View style={s.head}><Text style={s.headTitle}>등록된 매장폰</Text><NumericText style={s.count}>{list.rows.length}대</NumericText></View>
      {list.rows.map((row, index) => {
        const checking = list.busyId === row.id;
        return <View key={row.id} style={[s.row, index > 0 && s.divider]} testID={`scanner-row-${row.id}`}>
          <View style={s.icon}><AppIcon name="phone-portrait-outline" size={22} color={Colors.action} /></View>
          <View style={s.rowText}>
            <Text style={s.name}>{row.label || '매장폰'}</Text>
            <Text style={s.sub}>{checking ? '해제됐는지 확인하고 있어요' : scannerUsageText(row, nowMs)}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`${scannerUsageText(row, nowMs)} 매장폰 해제`} disabled={busy}
            accessibilityState={{ disabled: busy }} style={s.revoke} onPress={() => setConfirm(row)}>
            <Text style={[s.revokeText, busy && s.revokeOff]}>해제</Text>
          </Pressable>
        </View>;
      })}
    </View>;
  }

  return <SafeAreaView style={s.root} edges={['top', 'left', 'right']}>
    <AppBar title="매장폰" onBack={() => router.back()} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      {listCard()}
      {list.outcome === 'revoked' && <Text style={s.ok} accessibilityLiveRegion="polite">매장폰 등록을 해제했어요</Text>}
      {list.outcome === 'failed' && <Text style={s.bad} accessibilityRole="alert">해제하지 못했어요. 잠시 후 다시 눌러 주세요</Text>}
      {list.outcome === 'unknown' && <View style={s.note}>
        <AppIcon name="information-circle-outline" size={20} color={Colors.gray500} />
        <View style={s.noteText}><Text style={s.noteTitle}>해제됐는지 확인하지 못했어요</Text><Text style={s.noteBody}>목록을 다시 불러와 확인해 주세요</Text></View>
        <Pressable accessibilityRole="button" style={s.noteAction} onPress={() => { void list.recheck(); }}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View>}
      <Pressable accessibilityRole="button" style={s.primary} onPress={() => setRegistering(true)} testID="scanner-register">
        <Text style={s.primaryText}>새 매장폰 등록하기</Text>
      </Pressable>
    </ScrollView>
    <RegisterSheet visible={registering} onClose={() => { setRegistering(false); void list.refetch(); }} />
    <ConfirmDialog visible={!!confirm && !busy} title="이 매장폰 등록을 해제할까요?"
      message={confirm ? `${scannerUsageText(confirm, nowMs).split(' · ')[0]}한 매장폰이에요. 해제하면 이 매장폰으로 출퇴근을 찍을 수 없어요. 다시 쓰려면 새로 등록해요.` : ''}
      confirmLabel="해제하기" onClose={() => setConfirm(null)}
      onConfirm={() => { const id = confirm?.id; setConfirm(null); if (id) void list.revoke(id); }} />
  </SafeAreaView>;
}

/** 등록 QR 아래 시트: 순서 안내 2줄 + QR + 남은 시간. 시트를 열면 바로 QR을 받는다 */
function RegisterSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const pairing = useScannerPairing();
  const { issue } = pairing;
  const [nowMs, setNowMs] = useState(Date.now());
  useEffect(() => { if (visible) void issue(); }, [visible]); // 열 때마다 새 QR
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible]);
  return <TitledSheet visible={visible} title="매장폰으로 이 QR을 찍어 주세요" onClose={onClose}>
    <View style={s.steps}>
      <View style={s.step}><Text style={s.stepNo}>1</Text><Text style={s.stepText}>매장폰에서 래틀을 열고 로그인 화면 아래 <Text style={s.stepStrong}>매장폰으로 사용하기</Text>를 눌러요</Text></View>
      <View style={s.step}><Text style={s.stepNo}>2</Text><Text style={s.stepText}>매장폰 카메라로 아래 QR을 찍어요</Text></View>
    </View>
    <View style={s.qrArea}>
      {pairing.loading ? <SkeletonGroup label="매장폰 등록 QR 불러오는 중"><Skeleton width={232} height={232} radius={12} /></SkeletonGroup>
        : pairing.qr ? <AttendanceQrCode value={pairing.qr} label="매장폰 등록 QR" />
          : pairing.expired ? <View style={s.qrOff}><Text style={s.qrOffText}>QR 시간이 지났어요</Text></View>
            : pairing.error ? <View style={s.qrOff}><Text style={s.qrOffText}>등록 QR을 불러오지 못했어요</Text></View> : null}
    </View>
    {pairing.qr && !pairing.loading ? <Text style={s.timer}><NumericText style={s.timerStrong}>{remainingText(pairing.expiresAt, nowMs)}</NumericText> 남았어요</Text>
      : (pairing.expired || pairing.error) && !pairing.loading ? <Pressable accessibilityRole="button" style={s.primary} onPress={() => { void issue(); }}>
        <Text style={s.primaryText}>새 QR 열기</Text></Pressable> : null}
    <Text style={s.fine}>QR 하나로 매장폰 한 대만 등록할 수 있어요. 등록할 매장폰에만 보여 주세요.</Text>
    <Pressable accessibilityRole="button" style={s.close} onPress={onClose}><Text style={s.closeText}>닫기</Text></Pressable>
  </TitledSheet>;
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingLeft: 20, paddingRight: 12, paddingVertical: 8 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.bg, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  name: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  revoke: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  revokeText: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.gray500 },
  revokeOff: { color: Colors.gray300 },
  ok: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action, textAlign: 'center' },
  bad: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.danger, textAlign: 'center' },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: Colors.gray100, borderRadius: 14, padding: 12 },
  noteText: { flex: 1 },
  noteTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.black },
  noteBody: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray600 },
  noteAction: { minHeight: 44, justifyContent: 'center', alignSelf: 'center' },
  primary: { minHeight: 52, borderRadius: 14, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  steps: { gap: 8, marginTop: 2 },
  step: { flexDirection: 'row', gap: 10 },
  stepNo: { width: 22, height: 22, borderRadius: 11, overflow: 'hidden', backgroundColor: Colors.gray100, textAlign: 'center', lineHeight: 22,
    fontFamily: Fonts.geistSemiBold, fontSize: 12, color: Colors.gray700 },
  stepText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray600 },
  stepStrong: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  qrArea: { minHeight: 248, alignItems: 'center', justifyContent: 'center', paddingTop: 14 },
  qrOff: { width: 232, height: 232, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  qrOffText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  timer: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, textAlign: 'center', marginTop: 12 },
  timerStrong: { fontSize: Type.md, fontWeight: '600', color: Colors.black },
  fine: { fontFamily: Fonts.wantedRegular, fontSize: 12.5, lineHeight: 19, color: Colors.gray500, textAlign: 'center', marginTop: 10 },
  close: { minHeight: 52, borderRadius: 14, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  closeText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
});
