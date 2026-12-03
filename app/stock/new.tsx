/* design-system: DESIGN.md — S41 품목 추가 카드 틀(2026-12-03 질문함 RQ-42).
 * 이름·분류 / 단위 + 묶음으로 세기 / 남은 양 / 단가 카드, 아래 고정 '품목 추가하기'.
 * 숫자 칸은 빈칸에서 시작하고(안내 글자 0), 오류는 창 대신 칸 아래에 보이며 그 카드로 올라간다. */
import { useState, useRef } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, type TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { getErrorMessage } from '../../lib/utils/error';
import { useIngredients } from '../../lib/hooks/useIngredients';
import { useCategories } from '../../lib/hooks/useCategories';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { STOCK_UNITS } from '../../lib/utils/unit';
import { PackAmountHint, PackFieldsEditor } from '../../lib/components/stock/PackFieldsEditor';
import { packDraftOf, packFromDraft, packPayload, type PackDraft } from '../../lib/utils/packDraft';
import { PurchaseAppBar, PurchaseSaveBar, ui, useKeyboardScroll } from '../../lib/components/purchase/PurchaseUi';
import {
  AmountField, ChoiceChips, Column, FieldLabel, FormCard, HelpText, NumberHint, TextField, TwoColumns,
  cardOfField, formStyles, useCardScroll,
} from '../../lib/components/stock/IngredientFormParts';
import {
  AMOUNT_HELP, UNIT_HELP, firstErrorField, packPriceHint, parseAmountOrZero, parsePriceInput, priceHelp, validateIngredientForm, type IngredientFormErrors,
} from '../../lib/utils/ingredientForm';

export default function NewIngredientScreen() {
  const { canManageStock, permissionsReady, canSeeCost: canSeePrice } = useStorePermissions();
  const { store } = useAuth();
  if (!canManageStock) return <SafeAreaView style={formStyles.canvas}>
    <PurchaseAppBar title="품목 추가" onBack={() => router.back()} />
    <ErrorMessage message={permissionsReady ? '식자재 등록 권한이 없어요.' : '매장과 직원 권한을 확인한 뒤 다시 열어 주세요.'} />
  </SafeAreaView>;
  return <NewIngredientScreenForm key={store?.id} canSeePrice={canSeePrice} />;
}

/** canSeePrice: 파트타이머가 아니면 단가를 적는다(권한 표 2026-12-03). */
function NewIngredientScreenForm({ canSeePrice }: { canSeePrice: boolean }) {
  const { store } = useAuth();
  const { create } = useIngredients();
  const { categories } = useCategories();
  // 재고 확인 시트의 '품목 추가하기'는 그 분류를 미리 고른 채 연다(S07).
  const { category: categoryParam } = useLocalSearchParams<{ category?: string }>();
  const initialCategory = typeof categoryParam === 'string' ? categoryParam.slice(0, 40) : '';

  const [name, setName] = useState('');
  const [category, setCategory] = useState(initialCategory);
  const [unit, setUnit] = useState<string>(STOCK_UNITS[0]);
  // 숫자 칸은 빈칸(안내 글자 0)에서 시작한다. 빈칸은 0으로 저장한다.
  const [currentStock, setCurrentStock] = useState('');
  const [minStock, setMinStock] = useState('');
  // 단가는 빈칸(모름)에서 시작한다. 0원과 구분한다.
  const [lastPrice, setLastPrice] = useState('');
  const [packDraft, setPackDraft] = useState<PackDraft>(() => packDraftOf(null));
  const [errors, setErrors] = useState<IngredientFormErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const nameRef = useRef<TextInput>(null);
  // 다시 그려지기 전에 두 번 눌러도 한 번만 추가한다.
  const savingLock = useRef(false);
  const { scrollRef, focusInput, blurInput, onScroll } = useKeyboardScroll();
  const { onCardLayout, scrollToCard } = useCardScroll(scrollRef);

  const draftPack = packFromDraft(packDraft);
  const shownPack = draftPack === 'invalid' ? null : draftPack;
  const priceHint = packPriceHint(lastPrice, shownPack);
  const isDirty = name.trim().length > 0 || category !== initialCategory
    || currentStock !== '' || minStock !== '' || lastPrice !== '' || packDraft.enabled;
  const bypassLeaveGuard = useConfirmLeave(isDirty, { message: '지금 나가면 입력한 재고 정보가 저장되지 않아요.' });
  const clearError = (field: keyof IngredientFormErrors) => { if (errors[field]) setErrors(prev => ({ ...prev, [field]: undefined })); };
  const inputFocus = { onFocus: (event: { currentTarget: unknown }) => focusInput(event.currentTarget), onBlur: blurInput };

  async function handleSubmit() {
    if (savingLock.current || !store) return;
    const nextErrors = validateIngredientForm({ name, currentText: currentStock, minText: minStock, priceText: lastPrice,
      pack: draftPack, packLabel: packDraft.label, canManage: true, canSeePrice });
    const first = firstErrorField(nextErrors);
    setErrors(nextErrors);
    if (first) {
      scrollToCard(cardOfField(first));
      if (first === 'name') nameRef.current?.focus();
      return;
    }
    // 묶음은 켰을 때만 보낸다(SQL 20261203150000 적용 전 서버에 없는 칸을 보내지 않게).
    const pack = packPayload(packDraft, null);
    if (pack === 'invalid') return;
    const price = parsePriceInput(lastPrice);

    savingLock.current = true;
    setSubmitting(true);
    try {
      await create({
        store_id: store.id,
        name: name.trim(),
        category: category.trim() || '기타',
        unit,
        current_stock: parseAmountOrZero(currentStock) ?? 0,
        min_stock: parseAmountOrZero(minStock) ?? 0,
        // 단가를 볼 수 없는 역할이 추가한 품목은 단가 '모름'으로 둔다. 빈칸은 '모름'(null), 0원과 구분한다.
        last_price: canSeePrice && price !== 'invalid' ? price : null,
        ...pack,
      });
      bypassLeaveGuard();
      router.back();
    } catch (e: unknown) {
      Alert.alert('품목을 추가하지 못했어요', getErrorMessage(e, '잠시 뒤 다시 눌러 주세요.'));
    } finally {
      savingLock.current = false;
      setSubmitting(false);
    }
  }

  return <SafeAreaView style={formStyles.canvas} edges={['top', 'left', 'right']}>
    <PurchaseAppBar title="품목 추가" storeName={store?.name} onBack={() => router.back()} />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={formStyles.flex}>
      <ScrollView ref={scrollRef} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={ui.scroll}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
        <FormCard title="이름·분류" onLayout={onCardLayout('name')}>
          <TextField inputRef={nameRef} value={name} onChangeText={text => { setName(text); clearError('name'); }}
            placeholder="예) 원두, 우유, 설탕" accessibilityLabel="품목 이름" editable={!submitting} error={errors.name} {...inputFocus} />
          {categories.length > 0 && <>
            <FieldLabel>분류</FieldLabel>
            <ChoiceChips options={categories} value={category} role="button" disabled={submitting} accessibilityLabel="분류"
              onSelect={c => setCategory(prev => prev === c ? '' : c)} />
          </>}
        </FormCard>

        <FormCard title="단위" onLayout={onCardLayout('unit')}>
          <ChoiceChips options={STOCK_UNITS} value={unit} role="radio" disabled={submitting} accessibilityLabel="단위" onSelect={setUnit} />
          <HelpText>{UNIT_HELP}</HelpText>
          <PackFieldsEditor inline value={packDraft} onChange={next => { setPackDraft(next); clearError('pack'); }} unit={unit}
            disabled={submitting} error={errors.pack} />
        </FormCard>

        <FormCard title="남은 양" onLayout={onCardLayout('amount')}>
          <TwoColumns>
            <Column>
              <FieldLabel>지금 남은 양</FieldLabel>
              <AmountField value={currentStock} onChangeText={text => { setCurrentStock(text); clearError('current'); }} suffix={unit}
                accessibilityLabel="지금 남은 양" editable={!submitting} error={errors.current} {...inputFocus} />
              <PackAmountHint pack={shownPack} text={currentStock} kind="current" />
            </Column>
            <Column>
              <FieldLabel>적어요 기준</FieldLabel>
              <AmountField value={minStock} onChangeText={text => { setMinStock(text); clearError('min'); }} suffix={unit}
                accessibilityLabel="적어요 기준" editable={!submitting} error={errors.min} {...inputFocus} />
              <PackAmountHint pack={shownPack} text={minStock} kind="min" />
            </Column>
          </TwoColumns>
          <HelpText>{AMOUNT_HELP}</HelpText>
        </FormCard>

        {canSeePrice && <FormCard title="단가" meta="파트타이머에게는 안 보여요" onLayout={onCardLayout('price')}>
          <AmountField value={lastPrice} onChangeText={text => { setLastPrice(text); clearError('price'); }} suffix={`원 / 1${unit}`}
            placeholder="모름" accessibilityLabel="단가" editable={!submitting} error={errors.price} {...inputFocus} />
          {priceHint && <NumberHint>{priceHint}</NumberHint>}
          <HelpText>{priceHelp(unit)}</HelpText>
        </FormCard>}
      </ScrollView>
      <PurchaseSaveBar label={submitting ? '추가하는 중…' : '품목 추가하기'} accessibilityLabel="품목 추가하기"
        disabled={submitting} onPress={handleSubmit} />
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
