/* design-system: DESIGN.md — 매입 등록 매입일·거래처 줄(S29 v2 2026-11-30).
 * 매입일은 '오늘'을 파란 글자로 함께 보이고, 누르면 아래 시트 년·월·일 휠(오늘로 / 완료). 거래처는 아래 시트(찾기 + 최근 거래처). */
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { getPurchaseSuppliers } from '../../services/purchases';
import { DateWheel } from '../pickers';
import { TitledSheet } from '../ui/TitledSheet';
import { FieldError, PurchaseCard } from './PurchaseUi';

const SUPPLIER_LIMIT = 8;
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
export const dateLabel = (date: Date): string => `${date.getMonth() + 1}월 ${date.getDate()}일 (${DAYS[date.getDay()]})`;

/** 로컬 시간대 기준 YYYY-MM-DD */
export function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function dateFromIso(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

type Open = 'date' | 'supplier' | null;

export function PurchaseHeaderCard({ date, onDateChange, supplier, onSupplierChange, storeId, supplierError, disabled = false, pickedFromCalendar }: {
  date: Date; onDateChange: (date: Date) => void; supplier: string; onSupplierChange: (name: string) => void;
  storeId: string | undefined; supplierError?: string; disabled?: boolean;
  /** 매입 달력에서 누른 날짜(YYYY-MM-DD). 지금 매입일과 같고 오늘이 아니면 그 사실을 작게 알린다. */
  pickedFromCalendar?: string;
}) {
  const [open, setOpen] = useState<Open>(null);
  useEffect(() => { if (disabled) setOpen(null); }, [disabled]);
  const today = isoDate(new Date());
  const iso = isoDate(date);
  const isToday = iso === today;
  const fromCalendar = !isToday && !!pickedFromCalendar && pickedFromCalendar === iso;
  return <PurchaseCard label="매입일과 거래처" style={styles.card}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={`매입일 ${isToday ? '오늘 ' : ''}${dateLabel(date)}, 눌러서 바꾸기`}
      accessibilityState={{ disabled }} disabled={disabled} onPress={() => setOpen('date')} style={[styles.row, fromCalendar && styles.rowTall]}>
      <Text style={styles.key}>매입일</Text>
      <View style={styles.valueBox}>
        <Text numberOfLines={1} style={styles.value}>{isToday && <Text style={styles.today}>오늘 </Text>}{dateLabel(date)}</Text>
        {fromCalendar && <Text style={styles.sub}>매입 달력에서 누른 날이에요</Text>}
      </View>
      <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
    </TouchableOpacity>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={`거래처 ${supplier || '골라 주세요'}`} accessibilityState={{ disabled }}
      disabled={disabled} onPress={() => setOpen('supplier')} style={[styles.row, styles.rowLine]}>
      <Text style={styles.key}>거래처</Text>
      <Text numberOfLines={1} style={[styles.value, styles.valueFlex, !supplier && styles.placeholder, !!supplierError && styles.invalid]}>{supplier || '골라 주세요'}</Text>
      <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
    </TouchableOpacity>
    <FieldError message={supplierError} />
    <PurchaseDateSheet visible={open === 'date'} value={iso} today={today} onClose={() => setOpen(null)}
      onDone={next => { setOpen(null); if (next !== iso) onDateChange(dateFromIso(next)); }} />
    <TitledSheet visible={open === 'supplier'} title="거래처" onClose={() => setOpen(null)}>
      {storeId ? <SupplierPicker storeId={storeId} selected={supplier} onSelect={name => { onSupplierChange(name); setOpen(null); }} /> : null}
    </TitledSheet>
  </PurchaseCard>;
}

/** 매입일 시트: 년·월·일 휠. 앞으로 올 날은 고를 수 없다(완료를 끈다). 휠이 도는 동안에도 끈다. */
function PurchaseDateSheet({ visible, value, today, onClose, onDone }: {
  visible: boolean; value: string; today: string; onClose: () => void; onDone: (iso: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [moving, setMoving] = useState(false);
  useEffect(() => { if (visible) { setDraft(value); setMoving(false); } }, [visible, value]);
  const future = draft > today;
  const caption = future ? '앞으로 올 날은 고를 수 없어요' : `${dateLabel(dateFromIso(draft))}${draft === today ? ' · 오늘' : ''}`;
  return <TitledSheet visible={visible} title="매입일" onClose={onClose}>
    <DateWheel value={draft} onChange={setDraft} fallback={today} maxYear={Number(today.slice(0, 4))} onMoving={setMoving} caption={caption} />
    <View style={styles.sheetButtons}>
      <TouchableOpacity accessibilityRole="button" style={[styles.sheetButton, styles.soft]} onPress={() => setDraft(today)}>
        <Text style={styles.softText}>오늘로</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="매입일 고르기 완료" accessibilityState={{ disabled: future || moving }}
        disabled={future || moving} style={[styles.sheetButton, styles.primary, (future || moving) && styles.primaryOff]} onPress={() => onDone(draft)}>
        <Text style={[styles.primaryText, (future || moving) && styles.primaryTextOff]}>완료</Text>
      </TouchableOpacity>
    </View>
  </TitledSheet>;
}

function SupplierPicker({ storeId, selected, onSelect }: { storeId: string; selected: string; onSelect: (name: string) => void }) {
  const [query, setQuery] = useState('');
  const [names, setNames] = useState<string[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    getPurchaseSuppliers(storeId, controller.signal)
      .then(list => { if (!controller.signal.aborted) { setNames(list); setState('ready'); } })
      .catch(() => { if (!controller.signal.aborted) setState('failed'); });
    return () => controller.abort();
  }, [storeId, attempt]);
  const term = query.trim();
  const matches = names.filter(name => name.includes(term));
  const canAdd = !!term && !names.includes(term) && term.length <= 100;
  return <View style={styles.picker}>
    <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder="거래처 이름 찾기" placeholderTextColor={Colors.gray400}
      accessibilityLabel="거래처 검색" returnKeyType="done" maxLength={100} onSubmitEditing={() => { if (canAdd) onSelect(term); else if (matches.length === 1) onSelect(matches[0]); }} />
    <Text style={styles.section}>{term ? '찾은 거래처' : '최근 거래처'}</Text>
    {state === 'loading' && <Text style={styles.empty}>거래처를 불러오고 있어요.</Text>}
    {state === 'failed' && <View style={styles.failedRow}>
      <Text style={styles.empty}>거래처 목록을 불러오지 못했어요.</Text>
      <TouchableOpacity accessibilityRole="button" style={styles.retry} onPress={() => setAttempt(n => n + 1)}><Text style={styles.addText}>다시 불러오기</Text></TouchableOpacity>
    </View>}
    {state === 'ready' && !names.length && !term && <Text style={styles.empty}>등록된 거래처가 없어요. 이름을 적어 넣어 주세요.</Text>}
    {matches.slice(0, SUPPLIER_LIMIT).map(name => <TouchableOpacity key={name} accessibilityRole="button" accessibilityState={{ selected: name === selected }}
      style={[styles.option, name === selected && styles.optionOn]} onPress={() => onSelect(name)}>
      <Text numberOfLines={1} style={[styles.optionText, name === selected && styles.optionTextOn]}>{name}</Text>
      {name === selected && <AppIcon name="check" size={18} color={Colors.action} />}
    </TouchableOpacity>)}
    {matches.length > SUPPLIER_LIMIT && <Text style={styles.empty}>이름을 더 적으면 좁혀져요.</Text>}
    {canAdd && <TouchableOpacity accessibilityRole="button" style={[styles.option, styles.addOption]} onPress={() => onSelect(term)}>
      <Text numberOfLines={1} style={styles.addText}>+ '{term}' 새 거래처로 추가</Text>
    </TouchableOpacity>}
  </View>;
}

const styles = StyleSheet.create({
  card: { paddingVertical: 0, paddingLeft: 20, paddingRight: 16 },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowTall: { paddingVertical: 8 },
  rowLine: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  key: { width: 56, fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  valueBox: { flex: 1, minWidth: 0 },
  value: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  valueFlex: { flex: 1, minWidth: 0 },
  today: { fontFamily: Fonts.wantedSemiBold, color: Colors.action },
  sub: { marginTop: 1, fontFamily: Fonts.wantedMedium, fontSize: 12.5, color: Colors.gray500 },
  placeholder: { fontFamily: Fonts.wantedMedium, color: Colors.gray400 },
  invalid: { color: Colors.negative },
  sheetButtons: { flexDirection: 'row', gap: 8, marginTop: 20, marginBottom: 4 },
  sheetButton: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  soft: { backgroundColor: Colors.gray100 },
  softText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryOff: { backgroundColor: Colors.gray200 },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  primaryTextOff: { color: Colors.gray400 },
  picker: { paddingBottom: 8 },
  search: { minHeight: 48, borderWidth: 1, borderColor: Colors.homeBorder, borderRadius: 12, paddingHorizontal: 14, backgroundColor: Colors.white, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  section: { marginTop: 16, marginBottom: 8, fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray600 },
  option: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: Colors.gray50, marginBottom: 8 },
  optionOn: { backgroundColor: Colors.tinted },
  optionText: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  optionTextOn: { color: Colors.action },
  addOption: { backgroundColor: Colors.tinted },
  addText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  empty: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingVertical: 10 },
  failedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
});
