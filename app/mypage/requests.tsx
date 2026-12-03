import { useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Spacing } from '../../constants/designTokens';
import { useRequestApprovals } from '../../lib/hooks/useRequestApprovals';
import { shiftRangeText } from '../../lib/utils/overnightShift';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { AppBar, EmptyState } from '../../lib/components/ui';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 스케줄 변경 신청은 근무표 편집의 신청 시트에서 비교·승인·반려한다(사용자 결정 2026-12-01 Q5). */
function OpenScheduleEditButton() {
  return (
    <View style={styles.actionRow}>
      <TouchableOpacity style={styles.approveBtn} onPress={() => router.push('/schedule-edit?requests=1')} accessibilityRole="button"
        accessibilityHint="근무표 편집에서 지금 근무표와 비교해 승인하거나 반려해요" activeOpacity={0.7}>
        <Text style={styles.approveBtnText}>근무표 편집에서 확인하기</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function RequestApprovalsScreen() {
  const {
    scheduleRequests, loading, refreshing, ready, error, actionError, totalPending, refetch,
  } = useRequestApprovals();

  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  return (
    <SafeAreaView style={styles.container}>
      <AppBar title="요청함" onBack={() => router.back()} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {(error || actionError) && <ErrorMessage message={error || actionError!} onRetry={() => { void refetch(); }} />}
        {loading || refreshing ? (
          <SkeletonGroup label="요청 불러오는 중" style={styles.section}>
            <Skeleton width={96} height={12} radius={6} />
            {[0, 1].map(i => <View key={i} style={styles.card}>
              <Skeleton width="30%" height={14} />
              <Skeleton width="52%" height={12} radius={6} /><Skeleton width="44%" height={12} radius={6} />
              <View style={styles.actionRow}><Skeleton width="48%" height={44} radius={10} style={styles.skeletonButton} /><Skeleton width="48%" height={44} radius={10} style={styles.skeletonButton} /></View>
            </View>)}
          </SkeletonGroup>
        ) : !ready && scheduleRequests.length === 0 ? null : totalPending === 0 ? (
          <EmptyState icon="checkmark-done-outline" title="대기 중인 요청이 없어요" description="스케줄 변경 요청이 오면 여기에 표시돼요" />
        ) : (
          <>
            {scheduleRequests.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>스케줄 변경 요청</Text>
                {scheduleRequests.map(req => (
                  <View key={req.id} style={styles.card}>
                    <Text style={styles.cardName}>{req.employee_name}</Text>
                    <View style={styles.dayList}>
                      {req.days.map(d => (
                        <Text key={d.day_of_week} style={styles.dayLine}>
                          {WEEKDAYS[d.day_of_week]}요일 · {d.is_working ? d.start_time && d.end_time ? shiftRangeText(d.start_time, d.end_time) : '시간 미설정' : '휴무'}
                        </Text>
                      ))}
                    </View>
                    <OpenScheduleEditButton />
                  </View>
                ))}
              </View>
            )}

          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { padding: Spacing.screenX, paddingBottom: 40, gap: 20 },

  section: { gap: 10 },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: Colors.gray600 },

  card: {
    backgroundColor: Colors.white, borderRadius: 20, borderWidth: 1, borderColor: Colors.homeBorder,
    padding: 16, gap: 6,
  },
  cardName: { fontSize: 14, fontWeight: '700', color: Colors.black },
  dayList: { gap: 2 },
  dayLine: { fontVariant: ['tabular-nums'], fontSize: 13, fontWeight: '500', color: Colors.gray600 },
  reasonText: { fontSize: 12, fontWeight: '400', color: Colors.gray400, lineHeight: 17 },

  skeletonButton: { flex: 1 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  approveBtn: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingVertical: 10, borderRadius: 10, backgroundColor: Colors.primary },
  approveBtnText: { fontSize: 13, fontWeight: '600', color: Colors.white },
});
