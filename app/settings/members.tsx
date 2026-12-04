import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Alert,
  ScrollView, Share,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon } from '../../lib/icons/AppIcon';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../lib/contexts/AuthContext';
import { createStoreInviteCode, rejectStoreMember, removeStoreMember, transferStoreOwnership } from '../../lib/services/storeMembers';
import { useMemberApproval } from '../../lib/hooks/useMemberApproval';
import { MemberApprovalModal } from '../../lib/components/MemberApprovalModal';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useStoreMembers } from '../../lib/hooks/useStoreMembers';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { JoinOnboardingReview, MemberApprovalChoice, MemberApprovalResult, StoreMember } from '../../types';
import { getErrorMessage } from '../../lib/utils/error';
import { rejectedLabel } from '../../lib/utils/memberLabels';
import { useContactViewLog } from '../../lib/hooks/useContactViewLog';
import { DeviceApprovalSection } from '../../lib/components/members/DeviceApprovalSection';
import { currentMemberRoleLabel, leftMemberCaption, splitMembersByTenure } from '../../lib/utils/memberTenure';

export default function MembersScreen() {
  const { store, user, access, canManageStore, permissionRevision, refreshStore } = useAuth();
  const { members, loading, error, refetch: loadMembers } = useStoreMembers();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const approval = useMemberApproval();
  // 퇴사자까지 받아야 '떠난 사람'을 가를 수 있다(직원 행이 있는데 모두 퇴사 처리된 멤버).
  const { employees, refetch: loadEmployees } = useEmployees(true);
  const [leftOpen, setLeftOpen] = useState(false);
  const scope = `${user?.id}:${store?.id}:${permissionRevision}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useFocusEffect(useCallback(() => { void loadMembers(); void loadEmployees(); }, [loadMembers, loadEmployees]));

  async function runAction(action: () => Promise<void>) {
    if (busyRef.current || !store || !canManageStore) return;
    busyRef.current = true;
    setBusy(true);
    try { await action(); }
    catch (e: unknown) {
      if (mounted.current && scopeRef.current === scope) Alert.alert('처리 확인', getErrorMessage(e, '처리하지 못했어요. 다시 시도해주세요.'), [
        { text: '확인' }, { text: '직원 정보 확인', onPress: () => router.replace('/payroll') },
      ]);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function handleApprove(member: StoreMember) {
    void runAction(async () => {
      await approval.prepare(member);
    });
  }

  async function finishApproval(result: MemberApprovalResult, preserved = false) {
    if (!mounted.current || scopeRef.current !== scope) return;
    await loadMembers();
    if (!mounted.current || scopeRef.current !== scope) return;
    Alert.alert('합류했어요', preserved
      ? `${result.employee_name}님 계정을 연결했어요.\n기존 직원 정보와 급여 조건은 그대로 유지했어요.`
      : `${result.employee_name} 님의 직원 정보에 계정을 연결했어요.\n확정한 조건이 인건비에 반영됐어요. 급여 내역은 새로 생성하지 않았어요.`);
  }

  function handleChoice(choice: MemberApprovalChoice, review?: JoinOnboardingReview) {
    const selection = approval.selection;
    if (!selection || busy) return;
    const candidate = choice.kind === 'rehire' ? selection.candidates.find(e => e.id === choice.employeeId) : null;
    const preserved = review && 'preserve_existing_wage' in review && review.preserve_existing_wage === true;
    Alert.alert(
      '최종 합류 확인',
      `${preserved ? '기존 직원 정보와 급여 조건을 유지하고 계정만 연결할까요?' : '확인한 근무 조건과 계좌로 최종 합류 처리할까요?'}${candidate ? '\n선택한 기존 직원의 과거 급여 이력이 신청 계정에 연결돼요.' : ''}`,
      [{ text: '닫기', style: 'cancel' }, { text: '합류하기', onPress: () => {
        if (scopeRef.current !== scope || !mounted.current) return;
        void runAction(async () => {
          const result = await approval.confirm(choice, review);
          if (result) await finishApproval(result, preserved);
        });
      } }],
    );
  }

  function handleReject(member: StoreMember) {
    Alert.alert('참여 거절', `${member.applicant_name ?? member.user_email ?? '신청자'} 님의 참여를 거절할까요?\n거절하면 신청한 연락처·계좌·급여 정보는 지워져요.`, [
      { text: '취소', style: 'cancel' },
      { text: '거절', style: 'destructive', onPress: () => {
        if (scopeRef.current !== scope) return;
        void runAction(async () => {
          await rejectStoreMember(member.store_id, member.id);
          if (mounted.current && scopeRef.current === scope) await loadMembers();
        });
      } },
    ]);
  }

  function removeMessage(member: StoreMember, leftName?: string) {
    if (member.status === 'rejected') return `${rejectedLabel(member)}을 목록에서 지울까요?\n지우면 이 계정이 다시 신청할 수 있어요.`;
    if (leftName) return `${leftName} 님을 떠난 사람 목록에서 지울까요?\n지우면 이 계정은 매장에 들어올 수 없어요. 급여·근무 기록은 그대로 남아요.`;
    return `${member.applicant_name ?? member.user_email ?? '이 멤버'} 님을 매장에서 제거할까요?`;
  }

  function handleRemove(member: StoreMember, leftName?: string) {
    Alert.alert(leftName ? '목록에서 지우기' : '멤버 제거', removeMessage(member, leftName), [
      { text: '취소', style: 'cancel' },
      { text: '제거', style: 'destructive', onPress: () => {
        if (scopeRef.current !== scope) return;
        void runAction(async () => {
          await removeStoreMember(member.store_id, member.id);
          if (mounted.current && scopeRef.current === scope) await loadMembers();
        });
      } },
    ]);
  }

  function handleTransfer(member: StoreMember) {
    if (!access.can_transfer_ownership) return;
    Alert.alert('매장 소유권 이전', `${member.applicant_name ?? member.user_email ?? '선택한 멤버'} 님에게 소유권을 넘길까요? 상대방에게 매장 관리 권한이 부여돼요.`, [
      { text: '취소', style: 'cancel' },
      { text: '이전하기', style: 'destructive', onPress: () => {
        if (scopeRef.current !== scope || !store) return;
        void runAction(async () => {
          await transferStoreOwnership(store.id, member.id);
          if (mounted.current && scopeRef.current === scope) {
            await refreshStore();
            await loadMembers();
          }
        });
      } },
    ]);
  }

  const pending = useMemo(() => members.filter(m => m.status === 'pending'), [members]);
  const approved = useMemo(() => members.filter(m => m.status === 'approved'), [members]);
  const tenureContext = useMemo(
    () => ({ ownerId: store?.owner_id, managerMemberId: access.manager_member_id }),
    [store?.owner_id, access.manager_member_id],
  );
  const tenure = useMemo(() => splitMembersByTenure(approved, employees, tenureContext), [approved, employees, tenureContext]);
  const rejected = useMemo(() => members.filter(m => m.status === 'rejected'), [members]);
  // 승인 대기 목록에 신청자 연락처가 보이면 접근 기록을 남긴다(묶음 1-9).
  const pendingWithPhone = pending.filter(m => !!m.phone).length;
  useContactViewLog({ storeId: store?.id, targetKind: 'store_members', targetCount: pendingWithPhone, enabled: canManageStore && !loading && pendingWithPhone > 0 });

  function handleInvite() {
    if (!store) return;
    void runAction(async () => {
      const code = await createStoreInviteCode(store.id);
      if (mounted.current && scopeRef.current === scope) {
        const formatted = code.match(/.{1,4}/g)?.join('-') ?? code;
        await Share.share({ message: `${store.name} 직원 참여코드: ${formatted}\n래틀 앱 → 기존 매장 참여에서 입력해주세요. 코드는 발급일부터 7일간 사용할 수 있어요.` });
      }
    });
  }

  if (!canManageStore) return <SafeAreaView><Text>사장님이나 점장님에게 요청해주세요.</Text></SafeAreaView>;
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="뒤로가기">
          <AppIcon name="chevron-back" size={24} color={Colors.black} />
        </TouchableOpacity>
        <Text style={styles.title}>멤버 관리</Text>
        <View style={{ width: 44 }} />
      </View>

      {loading ? (
        <SkeletonGroup label="멤버 불러오는 중" style={styles.scroll}>
          <Skeleton width="92%" height={14} /><Skeleton width="64%" height={14} style={styles.skeletonGap} />
          <Skeleton height={44} radius={12} style={styles.skeletonBlock} />
          <Skeleton width={64} height={14} style={styles.skeletonBlock} />
          <View style={[styles.card, styles.skeletonGap]}>
            {[0, 1, 2, 3].map(i => <View key={i} style={[styles.row, i > 0 && styles.rowBorder]}>
              <View style={styles.rowLeft}>
                <Skeleton width={36} height={36} radius={18} />
                <View style={styles.rowInfo}><Skeleton width={i % 2 ? '48%' : '62%'} height={14} /><Skeleton width="40%" height={10} radius={6} style={styles.skeletonGap} /></View>
              </View>
              <Skeleton width={44} height={20} radius={6} />
            </View>)}
          </View>
        </SkeletonGroup>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          {error && <ErrorMessage message={error} onRetry={loadMembers} />}
          <Text style={styles.emptyText}>신청 정보를 확인·수정한 뒤 최종 합류를 승인해주세요. 확정 전에는 인건비에 반영되지 않아요.</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="직원 참여코드 공유" disabled={busy} onPress={handleInvite} style={styles.approveBtn}>
            <Text style={styles.approveBtnText}>직원 참여코드 공유</Text>
          </TouchableOpacity>
          {/* 승인 대기 */}
          {pending.length > 0 && (
            <>
              <Text style={styles.sectionTitle}>
                승인 대기
                <Text style={styles.badge}> {pending.length}</Text>
              </Text>
              <View style={styles.card}>
                {pending.map((m, i) => (
                  <View key={m.id} style={[styles.row, i > 0 && styles.rowBorder]}>
                    <View style={styles.rowLeft}>
                      <AppIcon name="person-circle-outline" size={36} color={Colors.gray300} />
                      <View style={styles.rowInfo}>
                        <Text style={styles.email}>{m.applicant_name ?? m.user_email ?? '알 수 없는 사용자'}</Text>
                        <Text style={styles.date}>
                          {m.phone ? `${m.phone} · ` : ''}{new Date(m.created_at).toLocaleDateString('ko-KR')} 신청
                        </Text>
                      </View>
                    </View>
                    <View style={styles.actionBtns}>
                      <TouchableOpacity style={styles.approveBtn} disabled={busy} onPress={() => handleApprove(m)}>
                        <Text style={styles.approveBtnText}>신청 확인</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.rejectBtn} disabled={busy} onPress={() => handleReject(m)}>
                        <Text style={styles.rejectBtnText}>거절</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            </>
          )}

          {/* 출퇴근 휴대폰 변경 승인(질문함 #48) */}
          <DeviceApprovalSection />

          {/* 현재 멤버 */}
          <Text style={styles.sectionTitle}>현재 멤버</Text>
          {tenure.current.length === 0 ? (
            <Text style={styles.emptyText}>승인된 멤버가 없습니다.</Text>
          ) : (
            <View style={styles.card}>
              {tenure.current.map((m, i) => (
                <View key={m.id} style={[styles.row, i > 0 && styles.rowBorder]}>
                  <View style={styles.rowLeft}>
                    <AppIcon name="person-circle-outline" size={36} color={Colors.gray300} />
                    <View style={styles.rowInfo}>
                      <Text style={styles.email}>{m.applicant_name ?? m.user_email ?? '알 수 없는 사용자'}</Text>
                      <View style={styles.roleBadge}>
                        <Text style={[styles.roleText, m.id === access.manager_member_id && styles.roleAdmin]}>
                          {currentMemberRoleLabel(m, employees, tenureContext)}
                        </Text>
                      </View>
                    </View>
                  </View>
                  {access.can_transfer_ownership && store?.owner_id === user?.id && m.user_id !== user?.id && (
                    <TouchableOpacity disabled={busy} onPress={() => handleTransfer(m)} style={styles.rejectBtn}>
                      <Text style={styles.rejectBtnText}>소유권 이전</Text>
                    </TouchableOpacity>
                  )}
                  {canManageStore && m.user_id !== user?.id && m.user_id !== store?.owner_id && (
                    <TouchableOpacity disabled={busy} onPress={() => handleRemove(m)} style={styles.iconButton} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={`${m.applicant_name ?? m.user_email ?? '멤버'} 제거`}>
                      <AppIcon name="person-remove-outline" size={20} color={Colors.danger} />
                    </TouchableOpacity>
                  )}
                </View>
              ))}
            </View>
          )}

          {/* 떠난 사람: 퇴사 처리된 멤버. 기본 접힘, 이름·떠난 날만. 소유권 이전은 보이지 않는다. */}
          {tenure.left.length > 0 && (
            <>
              <TouchableOpacity
                onPress={() => setLeftOpen(open => !open)}
                style={styles.foldHeader}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityState={{ expanded: leftOpen }}
                accessibilityLabel={`떠난 사람 ${tenure.left.length}명, ${leftOpen ? '접기' : '펼치기'}`}
              >
                <Text style={styles.foldTitle}>
                  떠난 사람
                  <Text style={styles.foldCount}> {tenure.left.length}</Text>
                </Text>
                <AppIcon name={leftOpen ? 'chevron-up' : 'chevron-down'} size={18} color={Colors.gray500} />
              </TouchableOpacity>
              {leftOpen && (
                <View style={styles.card}>
                  {tenure.left.map(({ member: m, name, leftAt }, i) => (
                    <View key={m.id} style={[styles.row, i > 0 && styles.rowBorder]}>
                      <View style={styles.rowLeft}>
                        <AppIcon name="person-circle-outline" size={36} color={Colors.gray200} />
                        <View style={styles.rowInfo}>
                          <Text style={[styles.email, styles.leftName]}>{name}</Text>
                          <Text style={styles.date}>{leftMemberCaption(leftAt)}</Text>
                        </View>
                      </View>
                      {m.user_id !== user?.id && (
                        <TouchableOpacity disabled={busy} onPress={() => handleRemove(m, name)} style={styles.iconButton} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={`${name} 목록에서 지우기`}>
                          <AppIcon name="close-circle-outline" size={20} color={Colors.gray400} />
                        </TouchableOpacity>
                      )}
                    </View>
                  ))}
                </View>
              )}
            </>
          )}

          {/* 거절된 멤버 */}
          {rejected.length > 0 && (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 24 }]}>거절됨</Text>
              <View style={styles.card}>
                {rejected.map((m, i) => (
                  <View key={m.id} style={[styles.row, i > 0 && styles.rowBorder]}>
                    <View style={styles.rowLeft}>
                      <AppIcon name="person-circle-outline" size={36} color={Colors.gray200} />
                      <View style={styles.rowInfo}>
                        <Text style={[styles.email, { color: Colors.gray500 }]}>
                          {rejectedLabel(m)}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity disabled={busy} onPress={() => handleRemove(m)} style={styles.iconButton} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={`${rejectedLabel(m)} 제거`}>
                      <AppIcon name="close-circle-outline" size={20} color={Colors.gray400} />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            </>
          )}
        </ScrollView>
      )}
      {approval.selection && <MemberApprovalModal key={`${approval.selection.member.id}:${approval.selection.profile?.revision ?? 0}`} profile={approval.selection.profile} member={approval.selection.member} candidates={approval.selection.candidates} busy={busy} storeDefaults={store} onChoose={handleChoice} onReject={() => { const target = approval.selection!.member; approval.dismiss(); handleReject(target); }} onClose={approval.dismiss} />}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 12, backgroundColor: Colors.homeCanvas,
    borderBottomWidth: 1, borderBottomColor: Colors.homeBorder,
  },
  backBtn: { width: 44, height: 44, justifyContent: 'center' },
  title: { flexShrink: 1, fontSize: 22, fontWeight: '700', color: Colors.black },
  scroll: { padding: 20, paddingBottom: 48 },
  skeletonGap: { marginTop: 8 },
  skeletonBlock: { marginTop: 16 },
  sectionTitle: {
    fontSize: 15, fontWeight: '700', color: Colors.black,
    marginBottom: 10, marginTop: 8,
  },
  badge: { fontSize: 15, fontWeight: '700', color: Colors.danger },
  emptyText: { fontSize: 14, color: Colors.gray500, marginBottom: 16 },
  card: {
    backgroundColor: Colors.white, borderRadius: 20,
    borderWidth: 1, borderColor: Colors.homeBorder, overflow: 'hidden',
    marginBottom: 16,
  },
  row: {
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, padding: 16,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.homeBorder },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 150 },
  rowInfo: { flex: 1 },
  email: { fontSize: 14, fontWeight: '600', color: Colors.black, marginBottom: 2 },
  date: { fontSize: 12, color: Colors.gray500 },
  roleBadge: { alignSelf: 'flex-start' },
  roleText: {
    fontSize: 11, fontWeight: '600', color: Colors.gray500,
    backgroundColor: Colors.gray100, paddingHorizontal: 8, paddingVertical: 2,
    borderRadius: 6, overflow: 'hidden',
  },
  roleAdmin: { color: Colors.primary, backgroundColor: Colors.tinted },
  actionBtns: { flexDirection: 'row', gap: 8 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  approveBtn: {
    backgroundColor: Colors.primary, paddingHorizontal: 14,
    paddingVertical: 7, borderRadius: 12, minHeight: 44, justifyContent: 'center',
  },
  approveBtnText: { color: Colors.white, fontSize: 13, fontWeight: '700' },
  rejectBtn: {
    borderWidth: 1, borderColor: Colors.gray200,
    paddingHorizontal: 14, paddingVertical: 7, borderRadius: 12, minHeight: 44, justifyContent: 'center',
  },
  rejectBtnText: { color: Colors.gray600, fontSize: 13, fontWeight: '600' },
  foldHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 44, marginTop: 8, marginBottom: 6,
  },
  foldTitle: { fontSize: 15, fontWeight: '700', color: Colors.gray600 },
  foldCount: { fontSize: 15, fontWeight: '700', color: Colors.gray500 },
  leftName: { color: Colors.gray600 },
});
