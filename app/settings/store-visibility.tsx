/* design-system: DESIGN.md — S48 열람 설정 v2(2026-12-03 확정): 세 줄 + 아래 시트(연파랑 선택), 그 줄만 저장. S34 손익 공유를 '손익' 줄로 합침. */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { Spacing } from '../../constants/designTokens';
import type { FinancialShareScope, StoreVisibilityScopes } from '../../types';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useRoleSettings } from '../../lib/hooks/useRoleSettings';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { AppBar } from '../../lib/components/ui';
import { TitledSheet } from '../../lib/components/ui/TitledSheet';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { InlineToast } from '../../lib/components/purchase/PurchaseUi';
import { ChoiceList, PrimaryButton } from '../../lib/components/store-fill/FillParts';
import { CardTip, InfoNote, SettingRow, SettingsCard } from '../../lib/components/store-settings/SettingParts';
import { SCOPE_LABELS, SCOPE_OPTIONS, VISIBILITY_ROWS, visibilitySheetTitle, type VisibilityKey } from '../../lib/components/store-settings/visibilityCopy';
import { useFlashToast } from '../../lib/components/store-settings/useFlashToast';
import { AppIcon } from '../../lib/icons/AppIcon';

/** 저장 뒤 결과를 확인해야 하는 상태. 이때는 줄을 잠그고 다시 저장하지 않게 한다. */
const NOTICE: Partial<Record<string, { message: string; action: string }>> = {
  savedRefresh: { message: '저장했어요. 바뀐 내용을 불러오지 못했어요.', action: '다시 불러오기' },
  unknown: { message: '저장됐는지 확인하지 못했어요. 다시 저장하지 말고 확인해 주세요.', action: '확인하기' },
  conflict: { message: '다른 곳에서 먼저 바꿨어요. 바뀐 설정을 확인해 주세요.', action: '확인하기' },
};

function scopesOf(value: StoreVisibilityScopes): StoreVisibilityScopes {
  return { financial_share_scope: value.financial_share_scope, attendance_share_scope: value.attendance_share_scope, payroll_share_scope: value.payroll_share_scope };
}

export default function VisibilitySettingsScreen() {
  const { refreshStore, store } = useAuth();
  const insets = useSafeAreaInsets();
  const state = useRoleSettings();
  const toast = useFlashToast();
  const [sheet, setSheet] = useState<VisibilityKey | null>(null);
  const [pick, setPick] = useState<FinancialShareScope | null>(null);
  const [retrying, setRetrying] = useState(false);
  const saving = state.outcome === 'saving';
  // 저장 직후 다시 불러오기가 끝날 때까지는 다음 저장이 받아지지 않으니 줄을 잠근다.
  const settling = state.outcome === 'saved';
  useConfirmLeave(saving, { blockLeave: saving });

  // 저장이 끝나면 시트를 닫고, 확인이 필요 없는 성공은 바로 정리해 다음 줄도 저장할 수 있게 한다.
  const lastOutcome = useRef('');
  const refetch = state.refetch;
  const showToast = toast.show;
  const savedKey = useRef<VisibilityKey | null>(null);
  useEffect(() => {
    if (state.outcome === lastOutcome.current) return;
    lastOutcome.current = state.outcome;
    if (['saved', 'savedRefresh', 'unknown', 'conflict'].includes(state.outcome)) { setSheet(null); setPick(null); }
    if (state.outcome === 'saved') { showToast('저장했어요'); void refetch(true); }
  }, [state.outcome, refetch, showToast]);

  async function resolveNotice() {
    if (retrying) return;
    setRetrying(true);
    try {
      if (state.outcome === 'savedRefresh' && store) {
        try { await refreshStore(store.id); } catch { toast.show('아직 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요'); return; }
      }
      await refetch(true);
    } finally { setRetrying(false); }
  }

  function openRow(key: VisibilityKey) {
    if (!state.visibility || NOTICE[state.outcome] || saving || settling) return;
    setPick(state.visibility[key]); setSheet(key);
  }
  function closeSheet() { if (!saving) { setSheet(null); setPick(null); } }
  function save() {
    if (!sheet || !pick || !state.visibility || pick === state.visibility[sheet]) return;
    savedKey.current = sheet;
    void state.save('visibility', { ...scopesOf(state.visibility), [sheet]: pick });
  }

  const notice = NOTICE[state.outcome];
  const row = VISIBILITY_ROWS.find(item => item.key === sheet) ?? null;
  return <SafeAreaView style={s.root} edges={['top']}>
    <AppBar title="열람 설정" transparent onBack={() => router.back()} />
    {!state.allowed ? <View style={s.content}><InfoNote message="열람 설정은 사장님만 바꿀 수 있어요." /></View>
      : state.error ? <ErrorMessage message="설정을 불러오지 못했어요. 잠시 뒤 다시 불러와 주세요" onRetry={() => { void state.refetch(true); }} />
      : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 40 }]} showsVerticalScrollIndicator={false}>
        {notice && <InfoNote message={notice.message} actionLabel={notice.action} onAction={() => void resolveNotice()} actionDisabled={retrying} />}
        {state.loading || !state.visibility ? <SkeletonGroup label="열람 설정 불러오는 중" style={s.skeletonCard}>
          {VISIBILITY_ROWS.map(item => <View key={item.key} style={s.skeletonRow}><Skeleton width={32} height={32} radius={10} /><View style={s.flex}><Skeleton width="44%" height={14} /></View><Skeleton width={64} height={14} /></View>)}
        </SkeletonGroup> : <SettingsCard>
          {VISIBILITY_ROWS.map((item, index) => <SettingRow key={item.key} first={index === 0} label={item.label} detail={item.what} icon={item.icon} tone={item.tone}
            value={SCOPE_LABELS[state.visibility![item.key]]} disabled={!!notice || saving || settling} onPress={() => openRow(item.key)} />)}
          <CardTip>본인 자료는 누구나 볼 수 있고, 사장님·점장님은 모두 볼 수 있어요.</CardTip>
        </SettingsCard>}
      </ScrollView>}
    <TitledSheet visible={!!row} title={row ? visibilitySheetTitle(row.label) : ''} onClose={closeSheet}>
      {row ? <>
        <Text style={s.description}>{row.what}{row.extra ? `\n${row.extra}` : ''}</Text>
        <ChoiceList options={SCOPE_OPTIONS} selected={pick} onSelect={setPick} disabled={saving} />
        {row.shareNotice && pick && pick !== 'none' ? <View testID="visibility-share-notice" style={s.notice} accessibilityLiveRegion="polite">
          <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} accessible={false} />
          <Text style={s.noticeText}>{row.shareNotice}</Text>
        </View> : null}
        {state.outcome === 'failed' && savedKey.current === row.key ? <Text style={s.error} accessibilityRole="alert">저장하지 못했어요. 다시 시도해 주세요.</Text> : null}
        <PrimaryButton label={saving ? '저장하고 있어요' : '저장하기'} onPress={save} disabled={saving || !pick || pick === state.visibility?.[row.key]} />
      </> : null}
    </TitledSheet>
    <InlineToast message={toast.message} bottom={insets.bottom + 24} />
  </SafeAreaView>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.homeCanvas },
  content: { paddingHorizontal: Spacing.screenX, paddingTop: 8, gap: 12 },
  flex: { flex: 1 },
  skeletonCard: { backgroundColor: Colors.white, borderRadius: 20, paddingVertical: 4 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 16 },
  description: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray600 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: Colors.contextBg },
  noticeText: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: 14, lineHeight: 21, color: Colors.gray700 },
  error: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.negative, marginTop: 8 },
});
