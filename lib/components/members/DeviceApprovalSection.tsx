/* design-system: DESIGN.md — 멤버 관리 안 '출퇴근 휴대폰 변경' 승인 칸(질문함 #48). 멤버 화면의 승인 대기 줄과 같은 모양. */
/* 서버 20261204173000(list_pending_attendance_devices)이 먼저 적용돼 있어야 한다. '다른 매장 대기' 줄은 20261205210000(N1)부터 온다. */
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { AppIcon } from '../../icons/AppIcon';
import { ErrorMessage } from '../ErrorMessage';
import { usePendingAttendanceDevices, type DeviceDecisionOutcome } from '../../hooks/usePendingAttendanceDevices';
import type { PendingAttendanceDevice } from '../../types/attendanceDeviceApproval';

const OUTCOME_TEXT: Record<Exclude<DeviceDecisionOutcome, ''>, string> = {
  approved: '승인했어요. 이제 새 휴대폰으로 출퇴근해요.',
  approvedWaiting: '승인했어요. 다른 매장도 승인하면 새 휴대폰으로 출퇴근해요.',
  approvedUnchecked: '승인했어요. 목록을 다시 불러와 확인해 주세요.',
  declined: '승인하지 않았어요. 쓰던 휴대폰으로 계속 출퇴근해요.',
  unknown: '처리됐는지 확인하지 못했어요. 목록을 다시 불러와 주세요.',
  failed: '처리하지 못했어요. 다시 시도해 주세요.',
};

function requestedText(row: PendingAttendanceDevice): string {
  const date = new Date(row.requested_at);
  return Number.isFinite(date.getTime()) ? `${date.toLocaleDateString('ko-KR')} 요청` : '요청';
}

/** 이 매장은 승인했고 다른 매장 승인을 기다리는 줄은 단추 없이 안내만 한다. */
function canDecide(row: PendingAttendanceDevice): boolean {
  return row.can_approve && !row.waiting_other_stores;
}

function rowSubText(row: PendingAttendanceDevice): string {
  if (row.waiting_other_stores) return '승인했어요. 다른 매장 승인을 기다려요';
  return row.can_approve ? `새 휴대폰 · ${requestedText(row)}` : '내 요청이에요. 사장님이 승인해요';
}

/** 승인 대기 휴대폰이 없으면 아무것도 그리지 않는다(목록을 못 받았을 때만 안내). */
export function DeviceApprovalSection() {
  const devices = usePendingAttendanceDevices();
  if (!devices.allowed || devices.loading) return null;
  if (devices.error && devices.rows.length === 0) {
    return <ErrorMessage message="휴대폰 변경 요청을 불러오지 못했어요." onRetry={() => { void devices.refetch(); }} />;
  }
  if (devices.rows.length === 0 && !devices.outcome) return null;

  function confirmDecline(row: PendingAttendanceDevice) {
    Alert.alert('휴대폰 변경 거절', `${row.employee_name} 님은 쓰던 휴대폰으로 계속 출퇴근해요. 새 휴대폰은 다시 요청해야 써요.`, [
      { text: '취소', style: 'cancel' },
      { text: '거절', style: 'destructive', onPress: () => { void devices.decide(row.device_id, 'decline'); } },
    ]);
  }

  // 목록을 다시 받다 실패했으면 남은 줄은 예전 값일 수 있어 단추를 끄고 다시 불러오게 한다.
  const stale = devices.error;
  const busy = devices.busyId != null || stale;
  return <View testID="device-approval-section">
    {devices.rows.length > 0 && <Text style={styles.sectionTitle} accessibilityRole="header">
      출퇴근 휴대폰 변경<Text style={styles.badge}> {devices.rows.length}</Text>
    </Text>}
    {!!devices.outcome && <Text accessibilityLiveRegion="polite" style={styles.outcome}>{OUTCOME_TEXT[devices.outcome]}</Text>}
    {devices.rows.length > 0 && <View style={styles.card}>
      {devices.rows.map((row, i) => <View key={row.device_id} style={[styles.row, i > 0 && styles.rowBorder]}>
        <View style={styles.rowLeft}>
          <AppIcon name="phone-portrait-outline" size={28} color={Colors.gray400} />
          <View style={styles.rowInfo}>
            <Text style={styles.name}>{row.employee_name}</Text>
            <Text style={styles.sub}>{rowSubText(row)}</Text>
          </View>
        </View>
        {canDecide(row) && <View style={styles.actions}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${row.employee_name} 님 새 휴대폰 승인`} accessibilityState={{ disabled: busy }}
            disabled={busy} onPress={() => { void devices.decide(row.device_id, 'approve'); }} style={[styles.approveBtn, busy && styles.disabled]}>
            <Text style={styles.approveText}>{devices.busyId === row.device_id ? '처리 중…' : '승인'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${row.employee_name} 님 새 휴대폰 거절`} accessibilityState={{ disabled: busy }}
            disabled={busy} onPress={() => confirmDecline(row)} style={[styles.rejectBtn, busy && styles.disabled]}>
            <Text style={styles.rejectText}>거절</Text>
          </TouchableOpacity>
        </View>}
      </View>)}
    </View>}
    {stale && devices.outcome !== 'unknown' && devices.outcome !== 'approvedUnchecked' && <Text accessibilityLiveRegion="polite" style={styles.outcome}>최신 요청을 불러오지 못했어요. 다시 불러온 뒤 처리해 주세요.</Text>}
    {(devices.outcome === 'unknown' || stale) && <TouchableOpacity accessibilityRole="button" onPress={() => { void devices.refetch(); }} style={styles.retry}>
      <Text style={styles.retryText}>다시 불러오기</Text>
    </TouchableOpacity>}
  </View>;
}

const styles = StyleSheet.create({
  sectionTitle: { fontSize: 15, fontWeight: '700', color: Colors.black, marginBottom: 10, marginTop: 8 },
  badge: { fontSize: 15, fontWeight: '700', color: Colors.danger },
  outcome: { fontSize: 13, color: Colors.gray600, marginBottom: 10 },
  card: { backgroundColor: Colors.white, borderRadius: 20, borderWidth: 1, borderColor: Colors.homeBorder, overflow: 'hidden', marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, padding: 16 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.homeBorder },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 150 },
  rowInfo: { flex: 1 },
  name: { fontSize: 14, fontWeight: '600', color: Colors.black, marginBottom: 2 },
  sub: { fontSize: 12, color: Colors.gray500 },
  actions: { flexDirection: 'row', gap: 8 },
  approveBtn: { backgroundColor: Colors.primary, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 12, minHeight: 44, justifyContent: 'center' },
  approveText: { color: Colors.white, fontSize: 13, fontWeight: '700' },
  rejectBtn: { borderWidth: 1, borderColor: Colors.gray200, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 12, minHeight: 44, justifyContent: 'center' },
  rejectText: { color: Colors.gray600, fontSize: 13, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', marginBottom: 16 },
  retryText: { color: Colors.action, fontSize: 14, fontWeight: '600' },
});
