/* design-system: S07 v2 확정(2026-11-30) + 묶음 단위(2026-12-03 RQ-25·26: 묶음 품목은 정수 묶음 수로 입력, '1팩 = 1,000ml') — 분류 확인 시트: '마지막 확인 12일 전 · 이도윤', 품목마다 수량 입력(고치면 연파랑),
 * '품목 추가하기'(정규직 이상)·'분류 고치기'(사장·점장), 아래 고정 '○○ 다 확인했어요'. */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { TitledSheet } from '../ui/TitledSheet';
import { getErrorMessage } from '../../utils/error';
import {
  changedCounts, draftToQuantity, formatMinStock, formatQuantity, initialCountText, lastCheckLine, openedPackNotice, stockStatus, type CategoryCheck, type StockItem,
} from '../../utils/stockCheck';
import { packOf } from '../../utils/pack';

export interface StockCheckSheetProps {
  category: string | null;
  items: StockItem[];
  check: CategoryCheck | undefined;
  /** 확인 기록 조회가 실패했으면 '기록 없음'으로 꾸미지 않는다(카드와 같은 문구). */
  checksFailed?: boolean;
  now: Date;
  canAddItem: boolean;
  canEditCategories: boolean;
  onClose: () => void;
  /** 시트가 완전히 닫힌 뒤(다음 화면·모달을 여기서 연다). */
  onDismiss: () => void;
  onAddItem: (category: string) => void;
  /** 품목 이름을 누르면 품목 정보(/stock/[id])로 — 이름·기준·단가 고치기 입구를 남긴다. */
  onOpenItem: (item: StockItem) => void;
  onEditCategories: () => void;
  onConfirm: (category: string, counts: { id: string; current_stock: number }[]) => Promise<void>;
}

function itemHint(item: StockItem): string | null {
  const status = stockStatus(item);
  if (status === 'out') return '다 떨어졌어요';
  if (status === 'low') return `기준 ${formatMinStock(item)}보다 적어요`;
  return null;
}

/** 묶음 품목은 '1팩 = 1,000ml'로 입력 단위를 알려 준다(2026-12-03 RQ-25: 뜯은 묶음은 빼고 정수로). */
function packHint(item: StockItem): string | null {
  const pack = packOf(item);
  return pack ? `1${pack.label} = ${formatQuantity(pack.size)}${item.unit}` : null;
}

export function StockCheckSheet(props: StockCheckSheetProps) {
  const { category, items, check, checksFailed = false, now, canAddItem, canEditCategories, onClose, onDismiss, onAddItem, onOpenItem, onEditCategories, onConfirm } = props;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openedFor = useRef<string | null>(null);
  // 다른 분류를 열면 입력을 새로 시작한다(같은 분류를 다시 열 때는 닫을 때 비운다).
  useEffect(() => {
    if (category && openedFor.current !== category) { setDrafts({}); setInvalid([]); setError(null); }
    openedFor.current = category;
  }, [category]);

  const isEdited = (item: StockItem) => drafts[item.id] !== undefined && draftToQuantity(item, drafts[item.id]) !== item.current_stock;
  const dirty = items.some(isEdited);

  function reset() { setDrafts({}); setInvalid([]); setError(null); }
  function close() {
    if (saving) return;
    if (!dirty) { reset(); onClose(); return; }
    Alert.alert('저장하지 않고 닫을까요?', '고친 수량이 저장되지 않아요.', [
      { text: '계속 적기', style: 'cancel' },
      { text: '닫기', style: 'destructive', onPress: () => { reset(); onClose(); } },
    ]);
  }
  async function confirm() {
    if (!category || saving) return;
    const result = changedCounts(items, drafts);
    setInvalid(result.invalid);
    if (result.invalid.length) {
      const packInvalid = items.some(item => result.invalid.includes(item.id) && packOf(item));
      setError(packInvalid ? '묶음 수는 0 이상의 정수로 적어 주세요.' : '수량을 0 이상의 숫자로 적어 주세요.');
      return;
    }
    setSaving(true); setError(null);
    try {
      await onConfirm(category, result.counts);
      reset();
    } catch (e) {
      setError(getErrorMessage(e, '확인을 남기지 못했어요. 다시 눌러 주세요.'));
    } finally { setSaving(false); }
  }
  function leaveFor(action: () => void) {
    if (dirty) {
      Alert.alert('저장하지 않고 닫을까요?', '고친 수량이 저장되지 않아요.', [
        { text: '계속 적기', style: 'cancel' },
        { text: '닫기', style: 'destructive', onPress: () => { reset(); action(); } },
      ]);
      return;
    }
    action();
  }

  const footer = category ? <View style={s.footer}>
    {(canAddItem || canEditCategories) && <View style={s.links}>
      {canAddItem && <Pressable onPress={() => leaveFor(() => onAddItem(category))} accessibilityRole="button" style={({ pressed }) => [s.link, pressed && s.pressed]}>
        <Text style={s.linkText}>품목 추가하기</Text>
      </Pressable>}
      {canEditCategories && <Pressable onPress={() => leaveFor(onEditCategories)} accessibilityRole="button" style={({ pressed }) => [s.link, pressed && s.pressed]}>
        <Text style={s.linkText}>분류 고치기</Text>
      </Pressable>}
    </View>}
    {error && <Text style={s.error} accessibilityLiveRegion="polite" accessibilityRole="alert">{error}</Text>}
    <Pressable onPress={confirm} disabled={saving} accessibilityRole="button" accessibilityState={{ disabled: saving, busy: saving }}
      style={({ pressed }) => [s.primary, (pressed || saving) && s.primaryPressed]}>
      {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={s.primaryText}>{category} 다 확인했어요</Text>}
    </Pressable>
  </View> : null;

  const openedNotice = openedPackNotice(items);
  return <TitledSheet visible={!!category} title={category ?? ''} onClose={close} onDismiss={onDismiss} footer={footer}>
    <Text style={s.lead}>{checksFailed && !check ? '확인 기록을 못 불러왔어요' : lastCheckLine(check, now)}</Text>
    <Text style={s.lead}>남은 양이 다르면 고치고, 다 봤으면 아래 버튼을 눌러 주세요.</Text>
    {openedNotice && <Text style={s.lead}>{openedNotice}</Text>}
    <View style={s.list}>
      {items.map((item, index) => {
        const draft = drafts[item.id];
        const value = draft ?? initialCountText(item);
        const edited = isEdited(item);
        const pack = packOf(item);
        const hint = itemHint(item) ?? packHint(item);
        const bad = invalid.includes(item.id);
        return <View key={item.id} style={[s.row, index < items.length - 1 && s.rowLine]}>
          <Pressable onPress={() => leaveFor(() => onOpenItem(item))} disabled={saving} accessibilityRole="button"
            accessibilityLabel={`${item.name}${hint ? `, ${hint}` : ''}`} accessibilityHint="품목 정보를 열어요" style={s.rowText}>
            <Text style={s.name} numberOfLines={2}>{item.name}</Text>
            {hint && <Text style={s.hint}>{hint}</Text>}
          </Pressable>
          <View style={[s.input, edited && s.inputEdited, bad && s.inputBad]}>
            <TextInput value={value} onChangeText={text => { setDrafts(prev => ({ ...prev, [item.id]: text })); setInvalid(list => list.filter(id => id !== item.id)); }}
              keyboardType={pack ? 'number-pad' : 'decimal-pad'} inputMode={pack ? 'numeric' : 'decimal'} selectTextOnFocus maxLength={pack ? 6 : 12} editable={!saving}
              accessibilityLabel={`${item.name} 남은 양, ${pack ? `${pack.label} 수, 1${pack.label}은 ${formatQuantity(pack.size)}${item.unit}` : item.unit}`} style={s.inputText} />
            <Text style={s.unit}>{pack ? pack.label : item.unit}</Text>
          </View>
        </View>;
      })}
      {!items.length && <Text style={s.lead}>이 분류에는 아직 품목이 없어요.</Text>}
    </View>
  </TitledSheet>;
}

const s = StyleSheet.create({
  lead: { fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray500 },
  list: { marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, minHeight: 56 },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.gray200 },
  rowText: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center' },
  name: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.black },
  hint: { marginTop: 2, fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  input: { width: 132, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, borderRadius: 14, backgroundColor: Colors.gray100, borderWidth: 1.5, borderColor: 'transparent' },
  inputEdited: { backgroundColor: Colors.bg },
  inputBad: { borderColor: Colors.negative },
  inputText: { flex: 1, minWidth: 0, textAlign: 'right', fontFamily: Fonts.geistSemiBold, fontSize: 17, color: Colors.black, paddingVertical: 8, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  footer: { paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.gray200, gap: 8 },
  links: { flexDirection: 'row', justifyContent: 'center', gap: 24 },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 10 },
  linkText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray600 },
  error: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.negative, textAlign: 'center' },
  primary: { minHeight: 52, borderRadius: 16, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  primaryPressed: { opacity: 0.85 },
  primaryText: { fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.white },
  pressed: { backgroundColor: Colors.gray50 },
});
