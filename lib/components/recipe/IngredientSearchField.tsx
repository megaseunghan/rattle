/* design-system: DESIGN.md — S32 레시피 재료 '+ 추가' 시트를 재료 목록 맨 아래 검색 칸으로 바꿈(RQ-29 2026-12-03, docs/intent/키보드-입력-흐름.md).
 * 검색어를 치면 같은 매장 재료가 바로 걸러지고, 누르면 줄로 붙는다(시트 없음). 맞는 재료가 없으면 "'우유' 새 재료로 추가" 한 줄 →
 * 그 자리에서 단위만 고르면 등록하고 줄로 붙인다. 이미 넣은 재료는 '추가됨'으로 흐리게 둔다. */
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import type { Ingredient } from '../../../types';
import { searchIngredients } from '../../utils/ingredientSearch';
import { STOCK_UNITS } from '../../utils/unit';

export interface NewIngredientInput { name: string; unit: string; price: string }

interface IngredientSearchFieldProps {
  ingredients: readonly Ingredient[];
  addedIds: ReadonlySet<string>;
  /** 단가 칸은 원가를 볼 수 있는 역할에만 보인다. 비우면 '모름'(null)으로 저장한다. */
  canSeeCost: boolean;
  /**
   * 매장 재료를 끝까지 다 불러왔는지. 다 불러오기 전·실패했을 때는 '새 재료로 추가'를 숨긴다
   * (못 불러온 재료를 같은 이름으로 또 만들지 않게).
   */
  listState: 'ready' | 'loading' | 'failed';
  onRetryList: () => void;
  disabled?: boolean;
  onPick: (ingredient: Ingredient) => void;
  /** 새 재료를 등록하고 줄로 붙였으면 true. 실패하면 입력을 그대로 둔다. */
  onCreate: (input: NewIngredientInput) => Promise<boolean>;
  /** 칸과 결과가 키보드에 가리지 않게 맞춘다(useKeyboardScroll.focusInput·blurInput). */
  onReveal: (target: unknown) => void;
  onBlur: () => void;
}

export function IngredientSearchField({ ingredients, addedIds, canSeeCost, listState, onRetryList, disabled = false, onPick, onCreate, onReveal, onBlur }: IngredientSearchFieldProps) {
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [unit, setUnit] = useState('');
  const [price, setPrice] = useState('');
  const [saving, setSaving] = useState(false);
  const box = useRef<View>(null);
  // 검색·단가 칸에 커서가 있을 때만 결과가 키보드에 가리지 않게 맞춘다(다른 칸을 고치는 중에 화면이 튀지 않게).
  const focused = useRef(false);
  const savingRef = useRef(false);
  const name = query.trim();
  const { matches, hasExact } = useMemo(() => searchIngredients(ingredients, query), [ingredients, query]);
  const showCreate = !!name && !hasExact && listState === 'ready';
  const showListState = !!name && !hasExact && listState !== 'ready';
  const reveal = () => { focused.current = true; onReveal(box.current); };
  const leave = () => { focused.current = false; onBlur(); };

  const reset = () => { setQuery(''); setCreating(false); setUnit(''); setPrice(''); };
  const pick = (item: Ingredient) => { reset(); onPick(item); };
  const changeQuery = (value: string) => {
    setQuery(value);
    if (!value.trim()) { setCreating(false); setUnit(''); }
  };
  const create = async () => {
    if (!name || !unit || savingRef.current || disabled) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (await onCreate({ name, unit, price })) reset();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const locked = saving || disabled;
  return <View ref={box} onLayout={() => { if (name && focused.current) onReveal(box.current); }} style={styles.box}>
    <TextInput
      style={styles.field}
      value={query}
      onChangeText={changeQuery}
      onFocus={reveal}
      onBlur={leave}
      editable={!disabled}
      autoCorrect={false}
      placeholder="재료 검색"
      placeholderTextColor={Colors.gray400}
      accessibilityLabel="재료 검색"
      returnKeyType="done"
    />
    {!!name && <View style={styles.results}>
      {matches.map(item => {
        const added = addedIds.has(item.id);
        return <Pressable key={item.id} disabled={added || disabled} onPress={() => pick(item)}
          style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          accessibilityRole="button" accessibilityState={{ disabled: added || disabled }}
          accessibilityLabel={`${item.name}, ${item.unit}${added ? ', 이미 추가됨' : ', 추가'}`}>
          <Text style={[styles.rowName, added && styles.muted]} numberOfLines={1}>{item.name}</Text>
          <Text style={[styles.rowMeta, added && styles.muted]}>{added ? '추가됨' : item.unit}</Text>
        </Pressable>;
      })}
      {showCreate && !creating && <Pressable disabled={disabled} onPress={() => setCreating(true)}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]} accessibilityRole="button"
        accessibilityLabel={`${name} 새 재료로 추가`}>
        <Text style={styles.createText} numberOfLines={1}>'{name}' 새 재료로 추가</Text>
      </Pressable>}
      {showListState && (listState === 'failed'
        ? <Pressable onPress={onRetryList} style={({ pressed }) => [styles.row, pressed && styles.rowPressed]} accessibilityRole="button"
          accessibilityLabel="재료 목록을 못 불러왔어요. 다시 불러오기">
          <Text style={styles.stateText}>재료 목록을 못 불러왔어요</Text>
          <Text style={styles.createText}>다시 불러오기</Text>
        </Pressable>
        : <View style={styles.row}><Text style={styles.stateText}>재료 목록을 마저 불러오고 있어요</Text></View>)}
      {showCreate && creating && <View style={styles.createPanel}>
        <Text style={styles.createTitle} numberOfLines={1}>'{name}' 새 재료</Text>
        <Text style={styles.createHint}>단위를 고르면 등록하고 레시피에 넣어요.</Text>
        <View style={styles.units} accessibilityRole="radiogroup">
          {STOCK_UNITS.map(option => <Pressable key={option} onPress={() => setUnit(option)} disabled={locked}
            style={[styles.unitChip, unit === option && styles.unitChipActive]}
            accessibilityRole="radio" accessibilityState={{ checked: unit === option }} accessibilityLabel={`새 재료 단위 ${option}`}>
            <Text style={[styles.unitText, unit === option && styles.unitTextActive]}>{option}</Text>
          </Pressable>)}
        </View>
        {canSeeCost && <TextInput style={styles.priceField} value={price} onChangeText={setPrice} editable={!locked}
          onFocus={reveal} onBlur={leave}
          keyboardType="numeric" placeholder={unit ? `단가 (1${unit}당, 원) · 모르면 비워 두기` : '단가 (원) · 모르면 비워 두기'}
          placeholderTextColor={Colors.gray400} accessibilityLabel="새 재료 단가" />}
        <View style={styles.actions}>
          <Pressable style={styles.cancelBtn} onPress={() => { setCreating(false); setUnit(''); setPrice(''); }} disabled={locked} accessibilityRole="button">
            <Text style={styles.cancelText}>취소</Text>
          </Pressable>
          <Pressable style={[styles.saveBtn, (!unit || locked) && styles.saveBtnDisabled]} onPress={() => { void create(); }}
            disabled={!unit || locked} accessibilityRole="button" accessibilityLabel="새 재료 등록하고 넣기"
            accessibilityState={{ disabled: !unit || locked, busy: saving }}>
            {saving ? <ActivityIndicator size="small" color={Colors.white} /> : <Text style={styles.saveText}>등록하고 넣기</Text>}
          </Pressable>
        </View>
      </View>}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  box: { marginTop: 8 },
  field: {
    fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.black,
    backgroundColor: Colors.white, borderRadius: 16, borderWidth: 1, borderColor: Colors.homeBorder,
    paddingHorizontal: 14, paddingVertical: 11, minHeight: 48,
  },
  results: {
    marginTop: 6, backgroundColor: Colors.white, borderRadius: 16, borderWidth: 1, borderColor: Colors.homeBorder, overflow: 'hidden',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
    paddingHorizontal: 14, minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.gray200,
  },
  rowPressed: { backgroundColor: Colors.gray50 },
  rowName: { flex: 1, fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  rowMeta: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  muted: { color: Colors.gray300 },
  createText: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.primary },
  stateText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  createPanel: { padding: 14, gap: 10 },
  createTitle: { fontFamily: Fonts.wantedBold, fontSize: 15, color: Colors.black },
  createHint: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500, marginTop: -4 },
  units: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  unitChip: {
    minWidth: 48, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: Colors.gray200,
    backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center',
  },
  unitChipActive: { borderColor: Colors.primary, backgroundColor: Colors.bg },
  unitText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray600 },
  unitTextActive: { color: Colors.primary },
  priceField: {
    fontFamily: Fonts.geistRegular, fontVariant: ['tabular-nums'], fontSize: 14, color: Colors.black,
    backgroundColor: Colors.gray50, borderRadius: 12, borderWidth: 1, borderColor: Colors.homeBorder,
    paddingHorizontal: 12, minHeight: 44,
  },
  actions: { flexDirection: 'row', gap: 8 },
  cancelBtn: {
    flex: 1, minHeight: 44, borderRadius: 14, borderWidth: 1, borderColor: Colors.gray200, alignItems: 'center', justifyContent: 'center',
  },
  cancelText: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.gray500 },
  saveBtn: { flex: 2, minHeight: 44, borderRadius: 14, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  saveBtnDisabled: { opacity: 0.4 },
  saveText: { fontFamily: Fonts.wantedBold, fontSize: 14, color: Colors.white },
});
