/* design-system: DESIGN.md — S40 품목 정보 카드 틀(2026-12-03 질문함 RQ-42).
 * 사장·점장·직원: 이름·분류 / 단위 + 묶음으로 세기 / 남은 양 / 단가 카드, 아래 고정 '저장하기'.
 * 단위를 바꾸면 숫자는 그대로 두고 남은 양 카드에 안내 한 줄. 파트타이머: '남은 양 고치기' 카드 하나.
 * 묶음 품목은 남은 양·기준을 묶음 수로 적고 아래에 '= 10,000g'(질문함 RQ-43 A). 묶음이 없으면 품목 단위로 적는다. */
import { getErrorMessage, UserFacingError } from '../../lib/utils/error';
import { useState, useEffect, useRef, useMemo } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, type TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useIngredients } from '../../lib/hooks/useIngredients';
import { useCategories } from '../../lib/hooks/useCategories';
import { getIngredientById, type StockIngredient } from '../../lib/services/ingredients';
import { PackAmountHint, PackFieldsEditor } from '../../lib/components/stock/PackFieldsEditor';
import { packDraftOf, packFromDraft, packPayload, type PackDraft } from '../../lib/utils/packDraft';
import { packOf, type Pack } from '../../lib/utils/pack';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { STOCK_UNITS } from '../../lib/utils/unit';
import { BlueNotice, PurchaseAppBar, PurchaseSaveBar, ui, useKeyboardScroll } from '../../lib/components/purchase/PurchaseUi';
import {
  AmountField, ChoiceChips, Column, FieldLabel, FormCard, HelpText, InfoNote, NumberHint, TextField, TwoColumns,
  cardOfField, formStyles, useCardScroll,
} from '../../lib/components/stock/IngredientFormParts';
import {
  AMOUNT_HELP, PART_TIME_HELP, UNIT_HELP, amountTextToBase, baseAmountHint, firstErrorField, initialAmountTexts, openedPackHelp,
  packPriceHint, packSizeLabel, parsePriceInput, partTimeAmountHint, priceHelp, savedPackEntryNotice, unitChangeNotice,
  validateIngredientForm, type IngredientFormErrors,
} from '../../lib/utils/ingredientForm';
import { formatMinStock } from '../../lib/utils/stockCheck';

const SKELETON_ROWS = [0, 1, 2, 3];

export default function EditIngredientScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store } = useAuth();
  const scope = useMemo(() => ({}), [id, store?.id]);
  const active = useRef<object | null>(scope); active.current = scope;
  useEffect(() => { active.current = scope; return () => { active.current = null; }; }, [scope]);
  // 단가는 파트타이머만 못 보고 못 고친다(권한 표 2026-12-03, 서버도 파트타이머에게 단가를 주지 않음).
  const { canManageStock, canAdjustStock, canSeeCost: canSeePrice } = useStorePermissions();
  const { update } = useIngredients();
  const { categories } = useCategories();

  const [ingredient, setIngredient] = useState<StockIngredient | null>(null);
  const [fetchLoading, setFetchLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState<string>(STOCK_UNITS[0]);
  const [currentStock, setCurrentStock] = useState('0');
  const [minStock, setMinStock] = useState('0');
  const [lastPrice, setLastPrice] = useState('0');
  const [packDraft, setPackDraft] = useState<PackDraft>(() => packDraftOf(null));
  const [errors, setErrors] = useState<IngredientFormErrors>({});
  // 칸을 손댔는지. 손대지 않았으면 저장된 양을 그대로 보낸다(묶음 수로 보이며 뜯은 묶음 몫이 지워지지 않게). 묶음 수 칸은 온전한 묶음만 보이므로(10,200g → '10') 같은 글을 다시 적어도 손댄 것으로 본다(재고 세기 시트와 같게).
  const [touched, setTouched] = useState({ current: false, min: false });
  const [reload, setReload] = useState(0);
  const [savedNeedsRefresh, setSavedNeedsRefresh] = useState(false);
  const savingLock = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const nameRef = useRef<TextInput>(null);
  const { scrollRef, focusInput, blurInput, onScroll } = useKeyboardScroll();
  const { onCardLayout, scrollToCard } = useCardScroll(scrollRef);
  useEffect(() => { setSavedNeedsRefresh(false); }, [scope]);

  useEffect(() => {
    if (!id || !store) { setIngredient(null); setFetchError('매장과 식자재를 확인해주세요.'); setFetchLoading(false); return; }
    let cancelled = false;
    setIngredient(null);
    setFetchError(null);
    setFetchLoading(true);
    getIngredientById(id, { withPrice: canSeePrice })
      .then((item) => {
        if (cancelled) return;
        if (item.store_id !== store.id) throw new UserFacingError('현재 매장의 식자재가 아니에요.');
        setSavedNeedsRefresh(false);
        setErrors({});
        setIngredient(item);
        setName(item.name);
        setCategory(item.category);
        setUnit(item.unit);
        const texts = initialAmountTexts(item.current_stock, item.min_stock, packOf(item));
        setTouched({ current: false, min: false });
        setCurrentStock(texts.current);
        setMinStock(texts.min);
        setLastPrice(String(item.last_price ?? ''));
        setPackDraft(packDraftOf(item));
      })
      .catch((e) => { if (!cancelled) setFetchError(getErrorMessage(e, '식자재를 불러오지 못했습니다.')); })
      .finally(() => { if (!cancelled) setFetchLoading(false); });
    return () => { cancelled = true; };
  }, [id, store?.id, reload, canSeePrice]);

  const isDirty = !!ingredient && (
    (touched.current && amountTextToBase(currentStock, packOf(ingredient), 'current') !== ingredient.current_stock)
    || (canManageStock && (name !== ingredient.name
      || category !== ingredient.category
      || unit !== ingredient.unit
      || (touched.min && amountTextToBase(minStock, packOf(ingredient), 'min') !== ingredient.min_stock)
      || packPayload(packDraft, ingredient) !== null
      || (canSeePrice && lastPrice !== String(ingredient.last_price ?? ''))))
  );
  // 남은 양·기준 아래 '= 18팩' 안내. 고칠 수 있으면 입력 중인 묶음, 아니면 저장된 묶음.
  const draftPack = packFromDraft(packDraft);
  const shownPack: Pack | null = canManageStock ? (draftPack === 'invalid' ? null : draftPack) : (ingredient ? packOf(ingredient) : null);
  const bypassLeaveGuard = useConfirmLeave(isDirty && !savedNeedsRefresh, { blockLeave: submitting, message: '지금 나가면 수정한 재고 정보가 저장되지 않아요.' });
  const title = canManageStock ? '품목 정보' : '남은 양 고치기';

  if (fetchLoading) return <SafeAreaView style={formStyles.canvas} edges={['top', 'left', 'right']}>
    <PurchaseAppBar title={title} storeName={store?.name} onBack={() => router.back()} />
    <SkeletonGroup label="식자재 정보 불러오는 중" style={ui.scroll}>
      {SKELETON_ROWS.map(i => <View key={i} style={s.skeletonCard}>
        <Skeleton width={i % 2 ? 56 : 72} height={14} radius={7} style={s.skeletonLabel} />
        <Skeleton height={48} radius={12} />
      </View>)}
    </SkeletonGroup>
  </SafeAreaView>;
  if (fetchError) return <SafeAreaView style={formStyles.canvas}>{savedNeedsRefresh && <Text>재고는 저장됐어요. 저장된 정보를 다시 불러와 확인해주세요.</Text>}<ErrorMessage message={fetchError} onRetry={() => setReload(n => n + 1)} /></SafeAreaView>;
  if (!ingredient) return <SafeAreaView style={formStyles.canvas}><ErrorMessage message="식자재를 찾을 수 없습니다." /></SafeAreaView>;

  const locked = submitting || savedNeedsRefresh;
  // 남은 양·기준을 적는 단위: 저장된 묶음이 있으면 묶음 수(RQ-43 A). 화면에서 바꾸는 중인 묶음은 저장한 뒤부터 쓴다.
  const entryPack = packOf(ingredient);
  const currentBase = touched.current ? amountTextToBase(currentStock, entryPack, 'current') : ingredient.current_stock;
  const minBase = touched.min ? amountTextToBase(minStock, entryPack, 'min') : ingredient.min_stock;
  const editCurrent = (text: string) => { setCurrentStock(text); setTouched(prev => ({ ...prev, current: true })); clearError('current'); };
  const editMin = (text: string) => { setMinStock(text); setTouched(prev => ({ ...prev, min: true })); clearError('min'); };
  const packChanged = canManageStock && !!entryPack && packPayload(packDraft, ingredient) !== null;
  const clearError = (field: keyof IngredientFormErrors) => { if (errors[field]) setErrors(prev => ({ ...prev, [field]: undefined })); };
  const inputFocus = { onFocus: (event: { currentTarget: unknown }) => focusInput(event.currentTarget), onBlur: blurInput };

  async function handleSubmit() {
    if (savingLock.current || savedNeedsRefresh || !canAdjustStock || !ingredient || ingredient.store_id !== store?.id || ingredient.id !== id) return;
    // 손대지 않은 남은 양·기준은 검사하지 않고 그대로 보낸다(매입을 지우면 남은 양이 음수일 수 있어, 이름만 고쳐도 막히지 않게).
    const currentUnchanged = !touched.current;
    const minUnchanged = !touched.min;
    const nextErrors = validateIngredientForm({ name, currentText: currentUnchanged ? '' : currentStock, minText: minUnchanged ? '' : minStock,
      priceText: lastPrice, pack: draftPack, packLabel: packDraft.label, canManage: canManageStock, canSeePrice, entryPack });
    const first = firstErrorField(nextErrors);
    setErrors(nextErrors);
    if (first) {
      scrollToCard(cardOfField(first));
      if (first === 'name') nameRef.current?.focus();
      return;
    }
    const price = parsePriceInput(lastPrice);
    const pack = canManageStock ? packPayload(packDraft, ingredient) : null;
    if (pack === 'invalid' || price === 'invalid') return;
    const current = currentUnchanged ? ingredient.current_stock : amountTextToBase(currentStock, entryPack, 'current') ?? 0;
    savingLock.current = true;
    setSubmitting(true);
    try {
      const saved = await update(id!, canManageStock ? {
        // 묶음은 바뀐 때만 보낸다(packPayload).
        ...pack,
        name: name.trim(),
        category: category.trim() || '기타',
        unit,
        current_stock: current,
        min_stock: minUnchanged ? ingredient.min_stock : amountTextToBase(minStock, entryPack, 'min') ?? 0,
        // 단가를 못 받은 역할은 단가를 보내지 않는다(받지 못한 '모름'으로 덮어쓰지 않게).
        ...(canSeePrice && price !== ingredient.last_price && { last_price: price }),
      } : { current_stock: current });
      if (active.current !== scope) return;
      if (saved?.cacheRefreshFailed) {
        setSavedNeedsRefresh(true);
        Alert.alert('저장 완료 · 새로고침 필요', '재고는 저장됐어요. 아래 다시 불러오기를 눌러 확인해 주세요.');
        return;
      }
      bypassLeaveGuard();
      router.back();
    } catch (e: unknown) {
      if (active.current !== scope) return;
      Alert.alert('저장하지 못했어요', getErrorMessage(e, '잠시 뒤 다시 눌러 주세요.'));
    } finally {
      savingLock.current = false;
      setSubmitting(false);
    }
  }

  const unitNotice = canManageStock ? unitChangeNotice(ingredient.unit, unit) : null;
  const priceHint = packPriceHint(lastPrice, shownPack);

  return <SafeAreaView style={formStyles.canvas} edges={['top', 'left', 'right']}>
    <PurchaseAppBar title={title} storeName={store?.name} onBack={() => router.back()} />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={formStyles.flex}>
      <ScrollView ref={scrollRef} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={ui.scroll}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        {canManageStock ? <>
          <FormCard title="이름·분류" onLayout={onCardLayout('name')}>
            <TextField inputRef={nameRef} value={name} onChangeText={text => { setName(text); clearError('name'); }}
              placeholder="예) 원두, 우유, 설탕" accessibilityLabel="품목 이름" editable={!locked} error={errors.name} {...inputFocus} />
            {categories.length > 0 && <>
              <FieldLabel>분류</FieldLabel>
              <ChoiceChips options={categories} value={category} role="button" disabled={locked} accessibilityLabel="분류"
                onSelect={c => setCategory(prev => prev === c ? '' : c)} />
            </>}
          </FormCard>

          <FormCard title="단위" onLayout={onCardLayout('unit')}>
            <ChoiceChips options={STOCK_UNITS} value={unit} role="radio" disabled={locked} accessibilityLabel="단위" onSelect={setUnit} />
            <HelpText>{UNIT_HELP}</HelpText>
            <PackFieldsEditor inline value={packDraft} onChange={next => { setPackDraft(next); clearError('pack'); }} unit={unit}
              disabled={locked} error={errors.pack} />
          </FormCard>

          <FormCard title="남은 양" meta={entryPack ? packSizeLabel(entryPack, unit) : undefined} onLayout={onCardLayout('amount')}>
            <TwoColumns>
              <Column>
                <FieldLabel>지금 남은 양</FieldLabel>
                <AmountField value={currentStock} onChangeText={editCurrent} suffix={entryPack?.label ?? unit}
                  accessibilityLabel="지금 남은 양" editable={canAdjustStock && !locked} error={errors.current} {...inputFocus} />
                {entryPack ? <BaseHint base={currentBase} unit={unit} /> : <PackAmountHint pack={shownPack} text={currentStock} kind="current" />}
              </Column>
              <Column>
                <FieldLabel>적어요 기준</FieldLabel>
                <AmountField value={minStock} onChangeText={editMin} suffix={entryPack?.label ?? unit}
                  accessibilityLabel="적어요 기준" editable={!locked} error={errors.min} {...inputFocus} />
                {entryPack ? <BaseHint base={minBase} unit={unit} /> : <PackAmountHint pack={shownPack} text={minStock} kind="min" />}
              </Column>
            </TwoColumns>
            {entryPack ? <HelpText>{openedPackHelp(entryPack)}</HelpText> : !unitNotice && <HelpText>{AMOUNT_HELP}</HelpText>}
            {unitNotice && <InfoNote>{unitNotice}</InfoNote>}
            {packChanged && entryPack && <InfoNote>{savedPackEntryNotice(entryPack, unit)}</InfoNote>}
          </FormCard>

          {canSeePrice && <FormCard title="단가" meta="파트타이머에게는 안 보여요" onLayout={onCardLayout('price')}>
            <AmountField value={lastPrice} onChangeText={text => { setLastPrice(text); clearError('price'); }} suffix={`원 / 1${unit}`}
              placeholder="모름" accessibilityLabel="단가" editable={!locked} error={errors.price} {...inputFocus} />
            {priceHint && <NumberHint>{priceHint}</NumberHint>}
            <HelpText>{priceHelp(unit)}</HelpText>
          </FormCard>}
        </> : <>
          <FormCard title={ingredient.name} meta={`${ingredient.category} · ${entryPack ? packSizeLabel(entryPack, ingredient.unit) : ingredient.unit}`}
            onLayout={onCardLayout('amount')}>
            <FieldLabel>지금 남은 양</FieldLabel>
            <AmountField value={currentStock} onChangeText={editCurrent} suffix={entryPack?.label ?? ingredient.unit}
              accessibilityLabel="지금 남은 양" editable={canAdjustStock && !locked} error={errors.current} {...inputFocus} />
            <NumberHint>{partTimeAmountHint(currentBase, formatMinStock(ingredient), ingredient.unit, entryPack)}</NumberHint>
            {entryPack && <HelpText>{openedPackHelp(entryPack)}</HelpText>}
          </FormCard>
          <Text style={formStyles.outsideHelp}>{PART_TIME_HELP}</Text>
        </>}
        {!canAdjustStock && <Text style={[formStyles.outsideHelp, s.blocked]}>매장과 직원 권한을 확인한 뒤 고칠 수 있어요.</Text>}
      </ScrollView>
      {savedNeedsRefresh && <BlueNotice message="저장됐어요. 다시 불러와 확인해 주세요."
        action="다시 불러오기" onAction={() => setReload(n => n + 1)} />}
      <PurchaseSaveBar label={submitting ? '저장하는 중…' : '저장하기'} accessibilityLabel="저장하기"
        disabled={locked || !canAdjustStock} onPress={handleSubmit} />
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

/** 묶음 수 칸 아래 '= 10,000g'(잘못 적었으면 숨김). */
function BaseHint({ base, unit }: { base: number | null; unit: string }) {
  const text = baseAmountHint(base, unit);
  return text ? <NumberHint>{text}</NumberHint> : null;
}

const s = StyleSheet.create({
  skeletonCard: { marginBottom: 16 },
  skeletonLabel: { marginBottom: 8 },
  blocked: { marginTop: 8 },
});
