/* design-system: DESIGN.md · S16 내 급여명세 (시안 WP-v1, 확정 2026-12-03 · docs/intent/근무-급여-세부-화면.md) */
import { NumericText } from '../../lib/components/ui/NumericText';
import { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon } from '../../lib/icons/AppIcon';
import { router, useLocalSearchParams } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { CardStyle, Spacing, Type } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { getMyPayroll } from '../../lib/services/payroll';
import { Payroll } from '../../types';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { getErrorMessage } from '../../lib/utils/error';
import { resolveSelfEmployee } from '../../lib/utils/resolveSelfEmployee';
import { AppBar } from '../../lib/components/ui';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { InfoNote } from '../../lib/components/payroll/payrollUi';
import { PayslipView } from '../../lib/components/work/payslip/PayslipView';

export default function PayslipScreen() {
  const { user, store, realRole, devPreviewMode, devPreviewEmployeeId } = useAuth();
  const { employees, loading: employeesLoading, error: employeesError, refetch: refetchEmployees } = useEmployees();
  const myEmployee = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId);
  const isPreviewing = realRole === 'admin' && devPreviewMode !== 'self';

  useEffect(() => { refetchEmployees(); }, [refetchEmployees]);

  const now = new Date();
  // 내 근무 '받은 급여' 줄에서 그 달 명세로 바로 연다('YYYY-MM').
  const { month: monthParam } = useLocalSearchParams<{ month?: string }>();
  const [{ year, month }, setPeriod] = useState(() => {
    const match = typeof monthParam === 'string' ? monthParam.match(/^(\d{4})-(0[1-9]|1[0-2])$/) : null;
    return match ? { year: Number(match[1]), month: Number(match[2]) } : { year: now.getFullYear(), month: now.getMonth() + 1 };
  });
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ scope: object; payroll: Payroll | null; error: string | null } | null>(null);

  const yearMonth = `${year}-${String(month).padStart(2, '0')}`;
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;

  const employeeId = user?.id && store?.id && myEmployee?.store_id === store.id && !employeesError && !employeesLoading ? myEmployee?.id : undefined;
  const scope = useMemo(() => ({}), [user?.id, store?.id, realRole, devPreviewMode, devPreviewEmployeeId, employeeId, yearMonth, reload]);
  const payroll = result?.scope === scope ? result.payroll : null;
  const error = result?.scope === scope ? result.error : null;
  const loading = employeesLoading || (!!employeeId && result?.scope !== scope);

  useEffect(() => {
    if (!employeeId) return;
    let active = true;
    void getMyPayroll(employeeId, yearMonth).then(data => {
      if (active) setResult({ scope, payroll: data, error: null });
    }).catch(e => {
      if (active) setResult({ scope, payroll: null, error: getErrorMessage(e) });
    });
    return () => { active = false; };
  }, [scope, employeeId, yearMonth]);

  function prevMonth() {
    setPeriod(period => period.month === 1
      ? { year: period.year - 1, month: 12 }
      : { ...period, month: period.month - 1 });
  }
  function nextMonth() {
    if (isCurrentMonth) return;
    setPeriod(period => {
      if (period.year === now.getFullYear() && period.month === now.getMonth() + 1) return period;
      return period.month === 12
        ? { year: period.year + 1, month: 1 }
        : { ...period, month: period.month + 1 };
    });
  }

  return (
    <SafeAreaView style={styles.container}>
      <AppBar title="급여 명세서" onBack={() => router.back()} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {isPreviewing && myEmployee && <InfoNote>{myEmployee.name}님 급여 명세서 미리보기예요</InfoNote>}

        <View style={styles.monthNav}>
          <TouchableOpacity onPress={prevMonth} style={styles.monthButton} hitSlop={8} accessibilityRole="button" accessibilityLabel="이전 달">
            <AppIcon name="chevron-back" size={20} color={Colors.gray700} />
          </TouchableOpacity>
          <NumericText style={styles.monthLabel}>{year}년 {month}월</NumericText>
          <TouchableOpacity onPress={nextMonth} style={styles.monthButton} hitSlop={8} disabled={isCurrentMonth} accessibilityRole="button" accessibilityLabel="다음 달" accessibilityState={{ disabled: isCurrentMonth }}>
            <AppIcon name="chevron-forward" size={20} color={isCurrentMonth ? Colors.gray300 : Colors.gray700} />
          </TouchableOpacity>
        </View>

        {loading ? (
          <SkeletonGroup label="급여명세 불러오는 중" style={styles.skeleton}>
            <View style={styles.card}><Skeleton width="40%" height={16} /><Skeleton width="65%" height={32} /><Skeleton width="55%" height={14} radius={6} /></View>
            <View style={styles.card}>{[0, 1, 2].map(i => <Skeleton key={i} width={i === 2 ? '70%' : '100%'} height={16} />)}</View>
          </SkeletonGroup>
        ) : employeesError || error ? (
          <ErrorMessage message={employeesError || error!} onRetry={() => { if (employeesError) void refetchEmployees(); else setReload(n => n + 1); }} />
        ) : !employeeId ? (
          <Text style={styles.emptyText}>연결된 직원 정보를 확인해주세요.</Text>
        ) : !payroll ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{month}월 명세가 아직 없어요</Text>
            <Text style={styles.emptyText}>사장님이 급여를 만들면 여기서 볼 수 있어요.</Text>
          </View>
        ) : (
          <PayslipView payroll={payroll} month={month} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  scroll: { paddingHorizontal: Spacing.screenX, paddingTop: 4, paddingBottom: 40, gap: 12 },
  monthNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  monthButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthLabel: { fontFamily: Fonts.geistBold, fontSize: Type.lg, color: Colors.black, minWidth: 120, textAlign: 'center' },
  skeleton: { gap: 12 },
  card: { ...CardStyle, padding: 20, gap: 12 },
  empty: { alignItems: 'center', paddingTop: 60, paddingHorizontal: 20, gap: 6 },
  emptyTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.lg, color: Colors.black },
  emptyText: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, lineHeight: 22, color: Colors.gray500, textAlign: 'center' },
});
