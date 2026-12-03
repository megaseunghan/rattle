/* design-system: DESIGN.md — 매입 등록 임시 저장 시트 두 개(S29 v2 2026-11-30).
 * 나갈 때: '적던 매입을 임시 저장할까요?' 버튼 3개(임시 저장하고 나가기 / 저장하지 않고 나가기 / 계속 적기).
 * 열 때: '적다 만 매입이 있어요' 카드마다 지우기 / 이어서 적기, 아래 새로 적기. 금액 안 적은 건은 '금액 없음'(0원 아님). */
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import type { PurchaseTempDraft } from '../../types/purchaseTempDrafts';
import { savedAtLabel, tempDraftSummary } from '../../utils/purchaseTempDraft';
import { TitledSheet } from '../ui/TitledSheet';
import { won } from './PurchaseUi';

type Tone = 'primary' | 'soft' | 'plain';

function SheetButton({ label, tone, onPress, busy = false, disabled = false, accessibilityLabel }: {
  label: string; tone: Tone; onPress: () => void; busy?: boolean; disabled?: boolean; accessibilityLabel?: string;
}) {
  const off = disabled || busy;
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: off, busy }}
    disabled={off} onPress={onPress} style={[styles.button, styles[tone], off && tone !== 'plain' && styles.off]}>
    {busy ? <ActivityIndicator color={tone === 'primary' ? Colors.white : Colors.action} />
      : <Text style={[styles.buttonText, styles[`${tone}Text`]]}>{label}</Text>}
  </TouchableOpacity>;
}

export function PurchaseLeaveSheet({ visible, saving, hasPhotos, onSaveAndLeave, onLeave, onKeep, onDismiss }: {
  visible: boolean; saving: boolean; hasPhotos: boolean;
  onSaveAndLeave: () => void; onLeave: () => void; onKeep: () => void; onDismiss?: () => void;
}) {
  return <TitledSheet visible={visible} title="적던 매입을 임시 저장할까요?" onClose={() => { if (!saving) onKeep(); }} onDismiss={onDismiss}>
    <Text style={styles.body}>다음에 매입을 추가할 때 이어서 적을 수 있어요.{hasPhotos ? ' 고른 사진은 남지 않아요.' : ''}</Text>
    <View style={styles.column}>
      <SheetButton label="임시 저장하고 나가기" tone="primary" busy={saving} onPress={onSaveAndLeave} />
      <SheetButton label="저장하지 않고 나가기" tone="soft" disabled={saving} onPress={onLeave} />
      <SheetButton label="계속 적기" tone="plain" disabled={saving} onPress={onKeep} />
    </View>
  </TitledSheet>;
}

export function PurchaseDraftsSheet({ visible, drafts, onResume, onRemove, onNew, onDismiss }: {
  visible: boolean; drafts: readonly PurchaseTempDraft[];
  onResume: (draft: PurchaseTempDraft) => void; onRemove: (draft: PurchaseTempDraft) => void; onNew: () => void; onDismiss?: () => void;
}) {
  return <TitledSheet visible={visible} title="적다 만 매입이 있어요" onClose={onNew} onDismiss={onDismiss}>
    <Text style={styles.body}>{drafts.length ? '이어서 적거나, 필요 없으면 지워요.' : '임시 저장한 매입을 모두 지웠어요.'}</Text>
    {drafts.map(draft => {
      const summary = tempDraftSummary(draft);
      return <View key={draft.id} style={styles.draft}>
        <View style={styles.draftTop}>
          <View style={styles.draftIcon}><AppIcon name="document-text-outline" size={20} color={Colors.gray600} /></View>
          <View style={styles.draftText}>
            <Text numberOfLines={1} style={styles.draftTitle}>{summary.title}</Text>
            <Text numberOfLines={1} style={styles.draftDetail}>{summary.detail} · {savedAtLabel(draft.savedAt)}</Text>
          </View>
          {summary.total === null
            ? <Text style={styles.noAmount}>금액 없음</Text>
            : <Text style={styles.amount}>{won(summary.total)}<Text style={styles.unit}>원</Text></Text>}
        </View>
        <View style={styles.draftActions}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${summary.title} 임시 저장 지우기`} onPress={() => onRemove(draft)} style={[styles.small, styles.smallSoft]}>
            <Text style={styles.smallSoftText}>지우기</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${summary.title} 이어서 적기`} onPress={() => onResume(draft)} style={[styles.small, styles.smallPrimary]}>
            <Text style={styles.smallPrimaryText}>이어서 적기</Text>
          </TouchableOpacity>
        </View>
      </View>;
    })}
    <View style={styles.footer}><SheetButton label="새로 적기" tone="plain" onPress={onNew} /></View>
  </TitledSheet>;
}

const styles = StyleSheet.create({
  body: { marginBottom: 12, fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray500 },
  column: { gap: 8, marginTop: 8, marginBottom: 4 },
  button: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  primary: { backgroundColor: Colors.action },
  soft: { backgroundColor: Colors.gray100 },
  plain: { minHeight: 44, backgroundColor: 'transparent' },
  off: { opacity: 0.5 },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16 },
  primaryText: { color: Colors.white },
  softText: { color: Colors.gray700 },
  plainText: { fontFamily: Fonts.wantedMedium, color: Colors.gray500 },
  draft: { backgroundColor: Colors.gray50, borderRadius: 16, paddingVertical: 12, paddingLeft: 14, paddingRight: 12, marginBottom: 8 },
  draftTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  draftIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  draftText: { flex: 1, minWidth: 0 },
  draftTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  draftDetail: { marginTop: 2, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  amount: { fontFamily: Fonts.geistSemiBold, fontVariant: ['tabular-nums'], fontSize: 15, color: Colors.black },
  unit: { fontFamily: Fonts.wantedSemiBold, fontSize: 13 },
  noAmount: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray400 },
  draftActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  small: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  smallSoft: { width: 96, backgroundColor: Colors.white },
  smallSoftText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray700 },
  smallPrimary: { flex: 1, backgroundColor: Colors.action },
  smallPrimaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.white },
  footer: { marginTop: 8, marginBottom: 4 },
});
