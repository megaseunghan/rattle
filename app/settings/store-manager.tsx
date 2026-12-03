/* design-system: DESIGN.md — S47 점장 지정 v2(2026-12-03 확정): 지금 점장 카드 → 후보(연파랑) → 아래 고정 버튼 → 가운데 확인창. */
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useEmployees } from '../../lib/hooks/useEmployees';
import { useStoreMembers } from '../../lib/hooks/useStoreMembers';
import { useRoleSettings } from '../../lib/hooks/useRoleSettings';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { AppBar } from '../../lib/components/ui';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { InlineToast } from '../../lib/components/purchase/PurchaseUi';
import { PrimaryButton } from '../../lib/components/store-fill/FillParts';
import { CardTip, InfoNote, SettingsCard, TextAction } from '../../lib/components/store-settings/SettingParts';
import { useFlashToast } from '../../lib/components/store-settings/useFlashToast';

const NOTICE: Partial<Record<string, { message: string; action: string }>> = {
  savedRefresh: { message: '저장했어요. 바뀐 내용을 불러오지 못했어요.', action: '다시 불러오기' },
  unknown: { message: '저장됐는지 확인하지 못했어요. 다시 저장하지 말고 확인해 주세요.', action: '확인하기' },
  conflict: { message: '다른 곳에서 먼저 바꿨어요. 바뀐 점장을 확인해 주세요.', action: '확인하기' },
  failed: { message: '저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.', action: '다시 불러오기' },
};

export default function StoreManagerScreen() {
  const { user, store, devPreviewMode } = useAuth();
  return <ManagerForm key={`${user?.id}:${store?.id}:${devPreviewMode}`} />;
}

function ManagerForm() {
  const { store, refreshStore } = useAuth();
  const insets = useSafeAreaInsets();
  const state = useRoleSettings(); const members = useStoreMembers(); const employees = useEmployees();
  const toast = useFlashToast();
  const [selection, setSelection] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'assign' | 'remove' | null>(null);
  const [retrying, setRetrying] = useState(false);
  const pending = useRef<'assign' | 'remove' | null>(null);
  useEffect(() => { if (state.allowed) { void members.refetch(); void employees.refetch().catch(() => {}); } }, [state.allowed, members.refetch, employees.refetch]);
  const saving = state.outcome === 'saving';
  useConfirmLeave(saving, { blockLeave: saving });

  const current = members.members.find(member => member.id === state.access?.manager_member_id);
  const currentEmployee = employees.employees.find(employee => employee.id === state.access?.manager_employee_id);
  const currentName = currentEmployee?.name || current?.applicant_name || '지금 점장';
  const candidates = members.members.filter(member => member.status === 'approved' && member.user_id !== store?.owner_id && member.id !== current?.id)
    .flatMap(member => { const employee = employees.employees.find(item => item.user_id === member.user_id && item.is_active); return employee ? [{ member, employee }] : []; });
  const selected = candidates.find(candidate => candidate.member.id === selection);
  const notice = NOTICE[state.outcome];
  // 'saved'는 다시 불러오기가 끝날 때까지 다음 저장이 받아지지 않으니 함께 잠근다.
  const locked = saving || state.outcome === 'saved' || (!!notice && state.outcome !== 'failed');

  const lastOutcome = useRef('');
  const refetch = state.refetch;
  const showToast = toast.show;
  useEffect(() => {
    if (state.outcome === lastOutcome.current) return;
    lastOutcome.current = state.outcome;
    if (state.outcome !== 'saved') return;
    showToast(pending.current === 'remove' ? '점장을 해제했어요' : '점장을 정했어요');
    setSelection(null);
    void refetch(true); void members.refetch();
  }, [state.outcome, refetch, members.refetch, showToast]);

  async function resolveNotice() {
    if (retrying) return;
    setRetrying(true);
    try {
      if (state.outcome === 'savedRefresh' && store) {
        try { await refreshStore(store.id); } catch { showToast('아직 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요'); return; }
      }
      await Promise.all([refetch(true), members.refetch()]);
    } finally { setRetrying(false); }
  }
  function submit() {
    const action = confirm;
    if (!action) return;
    const id = action === 'remove' ? null : selection;
    pending.current = action;
    setConfirm(null);
    void state.save('manager', id);
  }

  const loading = state.loading || members.loading || employees.loading;
  const failed = state.error || members.error || employees.error;
  return <SafeAreaView style={s.root} edges={['top']}>
    <AppBar title="점장 지정" transparent onBack={() => router.back()} />
    {!state.allowed ? <View style={s.content}><InfoNote message="점장 지정은 사장님만 바꿀 수 있어요." /></View>
      : loading ? <SkeletonGroup label="점장 정보 불러오는 중" style={s.content}>
        <View style={s.skeletonCard}><Skeleton width="28%" height={14} /><Skeleton width="44%" height={22} /></View>
        <View style={s.skeletonCard}>{[0, 1, 2].map(i => <View key={i} style={s.skeletonRow}><Skeleton width={40} height={40} radius={20} /><View style={s.flex}><Skeleton width={i % 2 ? '40%' : '52%'} height={14} /></View></View>)}</View>
      </SkeletonGroup>
      : failed ? <ErrorMessage message="직원 정보를 불러오지 못했어요. 잠시 뒤 다시 불러와 주세요" onRetry={() => { void state.refetch(true); void members.refetch(); void employees.refetch().catch(() => {}); }} />
      : <>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, s.scrollBottom]} showsVerticalScrollIndicator={false}>
          {notice && <InfoNote message={notice.message} actionLabel={notice.action} onAction={() => void resolveNotice()} actionDisabled={retrying} />}
          <SettingsCard>
            <View style={s.current}>
              <View style={s.flex}>
                <Text style={s.currentCaption}>지금 점장</Text>
                <Text style={s.currentName}>{current ? `${currentName}님` : '아직 없어요'}</Text>
                {!current && <Text style={s.currentHelp}>점장을 정하면 급여·직원·출퇴근 관리를 맡길 수 있어요.</Text>}
              </View>
              {current && <TextAction label="해제하기" tone="gray" disabled={locked} onPress={() => setConfirm('remove')} />}
            </View>
          </SettingsCard>
          <SettingsCard caption={current ? '누구로 바꿀까요?' : '누구에게 맡길까요?'}>
            {!candidates.length ? <>
              <CardTip>맡길 직원이 아직 없어요. 합류를 승인하면 여기에 보여요.</CardTip>
              <View style={s.memberLink}><TextAction label="멤버 관리" onPress={() => router.push('/settings/members')} /></View>
            </> : <View style={s.people} accessibilityRole="radiogroup">
              {candidates.map(({ member, employee }) => {
                const checked = selection === member.id;
                return <Pressable key={member.id} accessibilityRole="radio" accessibilityLabel={`${employee.name}님`} accessibilityState={{ checked, disabled: locked }}
                  disabled={locked} onPress={() => setSelection(member.id)} style={({ pressed }) => [s.person, checked && s.personOn, pressed && !checked && s.pressed]}>
                  <View style={s.avatar}><Text style={s.avatarText}>{employee.name.slice(0, 1)}</Text></View>
                  <View style={s.flex}>
                    <Text style={[s.personName, checked && s.personNameOn]}>{employee.name}</Text>
                    <Text style={s.personType}>{employee.employment_type === 'part_time' ? '파트타이머' : '직원'}</Text>
                  </View>
                </Pressable>;
              })}
            </View>}
          </SettingsCard>
        </ScrollView>
        <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <PrimaryButton label={saving ? '저장하고 있어요' : current ? '점장 바꾸기' : '점장으로 정하기'} disabled={!selected || locked} onPress={() => setConfirm('assign')} />
        </View>
      </>}
    <Modal visible={confirm !== null && !locked && state.allowed} transparent animationType="fade" onRequestClose={() => setConfirm(null)}>
      <View style={s.shade}><View style={s.modal} accessibilityViewIsModal>
        <Text style={s.modalTitle} accessibilityRole="header">{confirm === 'remove' ? `${currentName}님의 점장을 해제할까요?` : current ? `${selected?.employee.name}님으로 점장을 바꿀까요?` : `${selected?.employee.name}님을 점장으로 정할까요?`}</Text>
        <Text style={s.modalBody}>{confirm === 'remove' ? '직원으로 돌아가고 관리 권한이 없어져요. 지금까지 기록은 그대로예요.' : current ? `${currentName}님은 직원으로 돌아가요. 지금까지 기록은 그대로예요.` : '급여·직원·출퇴근을 관리할 수 있어요.'}</Text>
        <View style={s.modalActions}>
          <TextAction label="닫기" tone="gray" onPress={() => setConfirm(null)} />
          <TextAction label={confirm === 'remove' ? '해제하기' : current ? '바꾸기' : '정하기'} onPress={submit} />
        </View>
      </View></View>
    </Modal>
    <InlineToast message={toast.message} bottom={insets.bottom + 96} />
  </SafeAreaView>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.homeCanvas },
  flex: { flex: 1, minWidth: 0 },
  content: { paddingHorizontal: Spacing.screenX, paddingTop: 8, gap: 12 },
  scrollBottom: { paddingBottom: 40 },
  skeletonCard: { backgroundColor: Colors.white, borderRadius: 20, padding: 16, gap: 12 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
  current: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingLeft: 20, paddingRight: 8 },
  currentCaption: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  currentName: { fontFamily: Fonts.wantedBold, fontSize: 18, lineHeight: 26, color: Colors.black, marginTop: 2 },
  currentHelp: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray500, marginTop: 4 },
  memberLink: { alignItems: 'flex-start', paddingHorizontal: 10, paddingBottom: 10 },
  people: { padding: 6 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 8, paddingLeft: 16, paddingRight: 14, borderRadius: 14 },
  personOn: { backgroundColor: Colors.bg },
  pressed: { backgroundColor: Colors.gray50 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.gray600 },
  personName: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, lineHeight: 22, color: Colors.black },
  personNameOn: { color: Colors.action },
  personType: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: 2 },
  footer: { paddingHorizontal: Spacing.screenX, paddingTop: 0, backgroundColor: Colors.homeCanvas },
  shade: { flex: 1, backgroundColor: Colors.overlayDetail, justifyContent: 'center', padding: Spacing.screenX },
  modal: { backgroundColor: Colors.white, borderRadius: 20, padding: 24, gap: 12 },
  modalTitle: { fontFamily: Fonts.wantedBold, fontSize: 18, lineHeight: 26, color: Colors.black },
  modalBody: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 4, marginTop: 4 },
});
