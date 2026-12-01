/**
 * 직접 입력 매장의 하루 시트(S25 B안). 날짜를 누르면 열려 보고 바로 고친다.
 * - 사장·점장·정규직: 카드·현금·할인·메모 입력, 처음 '매출 입력하기' / 고칠 때 '저장하기', 맨 아래 회색 '이 날 매출 삭제하기'.
 * - 파트타이머: 읽기 전용, 빈 날은 '아직 입력 전이에요' + 닫기.
 * 저장은 시트를 열 때 본 값 그대로일 때만 고친다(조건부 update). 충돌·실패 때는 작성 내용을 남긴다.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { formatDayLabel, formatWon } from '../../calendar/monthGrid';
import { useConfirmLeave } from '../../hooks/useConfirmLeave';
import type { ManualSaleSaveInput, ManualSaleSaveResult } from '../../hooks/useManualSaleSave';
import { manualSaleTotal, validateManualDraft } from '../../sales/salesMonth';
import type { ManualSale } from '../../../types';
import { TitledSheet } from '../ui/TitledSheet';
import { NumericText } from '../ui/NumericText';
import { AmountField, SaleReadOnlyBox } from './ManualSaleFields';

export interface ManualSaleDaySheetProps {
  storeId: string;
  /** 열린 날짜. null이면 닫혀 있다. */
  date: string | null;
  today: string;
  row: ManualSale | null;
  canEdit: boolean;
  saving: boolean;
  /** 조회 중·결과불명 삭제 등으로 삭제를 막을 때 */
  deleteLocked: boolean;
  deleting: boolean;
  onSave: (input: ManualSaleSaveInput) => Promise<ManualSaleSaveResult>;
  onDelete: (row: ManualSale) => void;
  /** 저장 충돌·실패 뒤 목록을 다시 받는다 */
  onReload: () => void;
  onClose: () => void;
}

interface Draft {
  card: string;
  cash: string;
  discount: string;
  memo: string;
}

function draftFrom(row: ManualSale | null): Draft {
  if (!row) return { card: '', cash: '', discount: '', memo: '' };
  const discount = Number(row.discount_amount);
  return { card: String(Number(row.card_amount)), cash: String(Number(row.cash_amount)), discount: discount > 0 ? String(discount) : '', memo: row.memo ?? '' };
}

const toNumber = (digits: string) => (digits ? Number(digits) : 0);

function isDirty(draft: Draft, row: ManualSale | null): boolean {
  const base = draftFrom(row);
  return toNumber(draft.card) !== toNumber(base.card) || toNumber(draft.cash) !== toNumber(base.cash)
    || toNumber(draft.discount) !== toNumber(base.discount) || draft.memo.trim() !== base.memo.trim();
}

export function ManualSaleDaySheet(props: ManualSaleDaySheetProps) {
  const { date, today } = props;
  const title = date ? `${formatDayLabel(date)}${date === today ? ' · 오늘' : ''}` : '';
  const [dirty, setDirty] = useState(false);
  const busy = props.saving || props.deleting;
  const close = () => {
    if (busy) return;
    if (!dirty) { props.onClose(); return; }
    Alert.alert('작성 내용을 버릴까요?', '저장하지 않은 내용은 사라져요.', [
      { text: '계속 작성', style: 'cancel' },
      { text: '버리기', style: 'destructive', onPress: props.onClose },
    ]);
  };
  useEffect(() => { if (!date) setDirty(false); }, [date]);
  return <TitledSheet visible={!!date} title={title} onClose={close}>
    {date && (props.canEdit
      ? <SaleEditor key={date} {...props} date={date} onDirtyChange={setDirty} />
      : <SaleViewOnly row={props.row} onClose={props.onClose} />)}
  </TitledSheet>;
}

function SaleViewOnly({ row, onClose }: { row: ManualSale | null; onClose: () => void }) {
  if (!row) {
    return <View style={s.body}>
      <Text style={s.emptyTitle}>아직 입력 전이에요</Text>
      <Text style={s.muted}>매장에서 입력하면 여기에 보여요.</Text>
      <Pressable onPress={onClose} accessibilityRole="button" style={[s.button, s.soft]}><Text style={s.softText}>닫기</Text></Pressable>
    </View>;
  }
  return <View style={s.body}>
    <SaleReadOnlyBox sale={{ total: manualSaleTotal(row), card: Number(row.card_amount), cash: Number(row.cash_amount), discount: Number(row.discount_amount) }} />
    {row.memo ? <Text style={[s.hint, s.gapTop]}>메모 · {row.memo}</Text> : null}
    <Text style={[s.hint, s.gapTop]}>입력·수정은 사장님·점장님·정규직 직원이 해요.</Text>
  </View>;
}

type EditorProps = ManualSaleDaySheetProps & { date: string; onDirtyChange: (dirty: boolean) => void };

function SaleEditor({ storeId, date, today, row, saving, deleting, deleteLocked, onSave, onDelete, onReload, onDirtyChange }: EditorProps) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(row));
  const [error, setError] = useState<string | null>(null);
  const card = toNumber(draft.card);
  const cash = toNumber(draft.cash);
  const discount = toNumber(draft.discount);
  const total = card + cash;
  const dirty = useMemo(() => isDirty(draft, row), [draft, row]);
  const invalid = validateManualDraft(card, cash, discount);
  const busy = saving || deleting;
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useConfirmLeave(dirty || busy, { blockLeave: busy });
  const update = (key: keyof Draft) => (value: string) => { setDraft(previous => ({ ...previous, [key]: value })); setError(null); };

  async function submit() {
    if (busy || invalid || (row && !dirty)) return;
    setError(null);
    const result = await onSave({ storeId, date, cardAmount: card, cashAmount: cash, discountAmount: discount, memo: draft.memo.trim() || null, expected: row });
    if (result.kind === 'error') { setError(result.message); onReload(); }
  }

  function confirmDelete() {
    if (!row || busy || deleteLocked) return;
    const month = Number(date.slice(5, 7));
    const day = Number(date.slice(8, 10));
    Alert.alert(`${month}월 ${day}일 매출을 삭제할까요?`,
      `카드 ${formatWon(Number(row.card_amount))} · 현금 ${formatWon(Number(row.cash_amount))}, 합계 ${formatWon(manualSaleTotal(row))}이 지워지고 손익에서도 빠져요. 되돌릴 수 없어요.`,
      [{ text: '닫기', style: 'cancel' }, { text: '삭제하기', style: 'destructive', onPress: () => onDelete(row) }]);
  }

  const showReload = !!error && dirty;
  return <View style={s.body}>
    {!row && <Text style={[s.muted, s.lead]}>{date === today ? '오늘 매출을 입력해요.' : '이 날 매출이 비어 있어요.'}</Text>}
    <AmountField label="카드" value={draft.card} onChange={update('card')} editable={!busy} />
    <View style={s.divider} />
    <AmountField label="현금" value={draft.cash} onChange={update('cash')} editable={!busy} />
    <View style={s.divider} />
    <AmountField label="할인" value={draft.discount} onChange={update('discount')} editable={!busy} />
    <View style={s.divider} />
    <View style={s.memoRow}>
      <TextInput style={s.memo} value={draft.memo} onChangeText={update('memo')} editable={!busy} maxLength={200}
        placeholder="메모 (예: 단체 예약)" placeholderTextColor={Colors.gray400} accessibilityLabel="메모" />
    </View>
    <View style={s.totalRow}>
      <Text style={s.totalLabel}>합계</Text>
      <NumericText style={s.totalValue}>{total > 0 ? formatWon(total) : '—'}</NumericText>
    </View>
    <Text style={s.hint}>카드·현금은 할인하고 받은 금액으로 적어요. 할인이 없으면 비워 두세요.</Text>
    {error && <Text style={s.error} accessibilityLiveRegion="assertive">{error}</Text>}
    {showReload && <Pressable onPress={() => { setDraft(draftFrom(row)); setError(null); }} accessibilityRole="button" style={s.textButton}>
      <Text style={s.link}>저장된 값 불러오기</Text>
    </Pressable>}
    <Pressable onPress={submit} disabled={busy || !!invalid || (!!row && !dirty)} accessibilityRole="button"
      accessibilityState={{ disabled: busy || !!invalid || (!!row && !dirty), busy: saving }}
      style={[s.button, s.primary, (busy || invalid || (row && !dirty)) && s.primaryOff]}>
      {saving ? <ActivityIndicator color={Colors.white} />
        : <Text style={[s.primaryText, (busy || invalid || (row && !dirty)) && s.primaryTextOff]}>{row ? '저장하기' : '매출 입력하기'}</Text>}
    </Pressable>
    {row && <View style={s.deleteLine}>
      <Pressable onPress={confirmDelete} disabled={busy || deleteLocked} accessibilityRole="button"
        accessibilityState={{ disabled: busy || deleteLocked, busy: deleting }} style={s.deleteButton}>
        {deleting ? <ActivityIndicator color={Colors.gray500} /> : <Text style={[s.deleteText, deleteLocked && s.deleteOff]}>이 날 매출 삭제하기</Text>}
      </Pressable>
    </View>}
  </View>;
}

const s = StyleSheet.create({
  body: { paddingBottom: 4 },
  lead: { marginBottom: 4 },
  gapTop: { marginTop: 10 },
  divider: { height: 1, backgroundColor: Colors.hairline },
  memoRow: { minHeight: 52, justifyContent: 'center' },
  memo: { height: 44, borderRadius: 12, backgroundColor: Colors.gray50, paddingHorizontal: 12, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  totalRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: Colors.gray200, marginTop: 4, paddingTop: 12 },
  totalLabel: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  totalValue: { fontSize: 20, fontWeight: '600', color: Colors.black },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 6 },
  muted: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500 },
  emptyTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 17, color: Colors.gray700, marginTop: 6, marginBottom: 4 },
  error: { fontFamily: Fonts.wantedMedium, fontSize: 13, lineHeight: 20, color: Colors.negative, marginTop: 10 },
  textButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.action },
  button: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  primary: { backgroundColor: Colors.action },
  primaryOff: { backgroundColor: Colors.gray200 },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.white },
  primaryTextOff: { color: Colors.gray400 },
  soft: { backgroundColor: Colors.gray100 },
  softText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray700 },
  deleteLine: { borderTopWidth: 1, borderTopColor: Colors.hairline, marginTop: 16, alignItems: 'center' },
  deleteButton: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', marginTop: 4 },
  deleteText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  deleteOff: { color: Colors.gray300 },
});
