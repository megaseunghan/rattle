/**
 * 하단 '내 근무' 탭(DESIGN.md 「탭 구조·주요 화면 시안 확정 · 2026-11-30」, 시안 WORK v2).
 * 누구나 본인 근무만 본다(2026-12-04 확정 시안): 직원 기록이 있으면 한 장 내려보기(오늘 칸 → 이번 달 달력 → 급여 요약),
 * 점장·직원 기록이 있는 사장도 같은 화면이다. 직원 기록이 없는 사장·점장은 안내 + 근무 관리 바로가기.
 * 매장 전체 출근 상태·사람 하루 기록·한 주 기록은 홈 근무표에 있다.
 * 화면 분기는 보기만 나눈다. 권한은 서버 RLS·RPC와 app/_layout.tsx 경로 차단이 검사한다.
 * active가 false(숨은 탭)면 자료를 받지 않는다.
 */
import { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { CardStyle, Spacing, Type } from '../../../constants/designTokens';
import { AppIcon } from '../../icons/AppIcon';
import { useAuth } from '../../contexts/AuthContext';
import { useEmployees } from '../../hooks/useEmployees';
import { resolveSelfEmployee } from '../../utils/resolveSelfEmployee';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { StaffWork } from './staff/StaffWork';
import { NoRecordWork } from './store/NoRecordWork';

export function MyWorkPanel({ active = true }: { active?: boolean }) {
  const { user, store, realRole, canManageStore, devPreviewMode, devPreviewEmployeeId } = useAuth();
  const { employees, loading, error, refetch } = useEmployees(false, active);
  const isPreviewing = realRole === 'admin' && devPreviewMode !== 'self';
  const myEmployee = resolveSelfEmployee(employees, user?.id, devPreviewEmployeeId);
  useEffect(() => { if (active) void refetch(); }, [active, refetch]);
  const scope = `${user?.id}:${store?.id}:${myEmployee?.id}:${devPreviewMode}:${devPreviewEmployeeId}`;
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false} testID="my-work">
    {isPreviewing && <View style={s.previewBanner}>
      <AppIcon name="information-circle-outline" size={16} color={Colors.gray500} accessible={false} />
      <Text style={s.previewBannerText}>{myEmployee ? `${myEmployee.name}님 화면을 미리 보는 중이에요` : '오른쪽 아래 테스트 보기 버튼에서 직원을 선택해주세요'}</Text>
    </View>}
    {myEmployee ? <StaffWork key={scope} employee={myEmployee} active={active} previewing={isPreviewing} />
      : loading ? <SkeletonGroup label="내 근무 불러오는 중" style={s.card}>
        <Skeleton width="50%" height={14} /><Skeleton width="70%" height={28} /><Skeleton width="100%" height={52} />
      </SkeletonGroup>
      : canManageStore && !isPreviewing && !error ? <NoRecordWork key={scope} active={active} />
      : !isPreviewing && <View style={s.card}>
        <Text style={s.title}>{error ? '내 근무를 불러오지 못했어요' : '아직 직원 정보가 연결되지 않았어요'}</Text>
        <Text style={s.note}>{error ? '잠시 후 다시 열어 주세요' : '사장님이나 점장님에게 합류 승인을 요청해 주세요. 승인되면 근무와 출퇴근을 여기서 볼 수 있어요'}</Text>
      </View>}
  </ScrollView>;
}

const s = StyleSheet.create({
  scroll: { padding: Spacing.screenX, paddingTop: 8, paddingBottom: 40, gap: 14 },
  card: { ...CardStyle, padding: 20, gap: 10 },
  title: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500 },
  previewBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Colors.contextBg, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  previewBannerText: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: 12, color: Colors.gray700 },
});
