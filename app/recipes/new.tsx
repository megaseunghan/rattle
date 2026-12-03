import { usePreviewWriteGuard } from '../../lib/hooks/usePreviewWriteGuard';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { AppBar } from '../../lib/components/ui';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { entityKey } from '../../lib/utils/listKeys';
import { SheetModal } from '../../lib/components/ui/SheetModal';
import { getErrorMessage } from '../../lib/utils/error';
import { useState, useMemo, useEffect, useCallback, memo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Pressable,
  ScrollView,
  Alert,
  Modal,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { AppIcon } from '../../lib/icons/AppIcon';
import { Colors } from '../../constants/colors';
import { Fonts } from '../../constants/fonts';
import { NumericText } from '../../lib/components/ui/NumericText';
import { useRecipes } from '../../lib/hooks/useRecipes';
import { useIngredients } from '../../lib/hooks/useIngredients';
import { useIngredientPrices } from '../../lib/hooks/useIngredientPrices';
import { applyIngredientPrices } from '../../lib/services/ingredients';
import { useAuth } from '../../lib/contexts/AuthContext';
import { getRecipeById, saveRecipeDetails, updateRecipeFull, type RecipePhotoChange } from '../../lib/services/recipes';
import { prepareRecipePhotoBytes } from '../../lib/media/recipePhoto';
import { recipeDetailsOf } from '../../lib/types/stockRecipe';
import { useRecipePhotoUrls } from '../../lib/hooks/useRecipePhotoUrls';
import {
  RecipeDetailsFields, emptyRecipeDetailsDraft, recipeDetailsChanged, type RecipeDetailsDraft,
} from '../../lib/components/recipe/RecipeDetailsFields';
import { updateIngredient } from '../../lib/services/ingredients';
import { Ingredient } from '../../types';
import { recipeLineCost, recipeUnitOptionsFor } from '../../lib/utils/unit';
import { useConfirmLeave } from '../../lib/hooks/useConfirmLeave';
import { parsePriceOrNull } from '../../lib/utils/price';
import { useKeyboardScroll } from '../../lib/hooks/useKeyboardScroll';
import { useFocusNext } from '../../lib/hooks/useFocusNext';

interface RecipeIngredientForm {
  ingredient: Ingredient;
  quantity: string;
  unit: string;
}

function itemsKey(items: RecipeIngredientForm[]): string {
  return JSON.stringify(items.map(i => ({ id: i.ingredient.id, quantity: i.quantity, unit: i.unit })));
}

const IngredientPickerRow = memo(function IngredientPickerRow({ item, already, onSelect }: {
  item: Ingredient; already: boolean; onSelect: (item: Ingredient) => void;
}) {
  const handlePress = useCallback(() => onSelect(item), [onSelect, item]);
  return (
      <TouchableOpacity
        style={[styles.pickerRow, already && styles.pickerRowAdded]}
        onPress={handlePress}
        disabled={already}
        accessibilityRole="button"
        accessibilityLabel={`${item.name}, ${item.unit}${already ? ', 이미 추가됨' : ', 추가'}`}
        accessibilityState={{ disabled: already }}
      >
        <Text style={[styles.pickerName, already && styles.pickerNameAdded]}>
          {item.name}
        </Text>
        <Text style={styles.pickerUnit}>{item.unit}</Text>
      </TouchableOpacity>
  );
});

export default function NewRecipeScreen() {
  const { canManageRecipes, permissionsReady } = useStorePermissions();
  const { store } = useAuth();
  if (!canManageRecipes) return <SafeAreaView style={styles.container}>
    <AppBar title="레시피 등록·수정" onBack={() => router.back()} />
    <ErrorMessage message={permissionsReady ? '레시피는 조회만 할 수 있어요. 등록·수정은 관리자나 담당 직원에게 요청해 주세요.' : '매장과 직원 권한을 확인한 뒤 다시 열어 주세요.'} />
  </SafeAreaView>;
  return <NewRecipeScreenForm key={store?.id} />;
}

function NewRecipeScreenForm() {
  // 만드는 법 마지막 칸(엔터로 새로 생긴 칸 포함)이 키보드에 가리지 않게 맨 아래로 스크롤한다. 만드는 법이 화면 맨 끝이다.
  // 재료 사용량 칸은 가린 만큼만 올린다(useKeyboardScroll).
  const { scrollRef, focusInput, blurInput, onScroll } = useKeyboardScroll();
  // 재료를 고르면 고르는 시트가 다 닫힌 뒤 그 재료 사용량 칸으로 커서를 옮긴다(docs/intent/키보드-입력-흐름.md).
  const quantityInputs = useFocusNext();
  const focusAfterPicker = useRef<string | null>(null);
  const onPickerDismissed = useCallback(() => {
    const id = focusAfterPicker.current;
    focusAfterPicker.current = null;
    if (id) quantityInputs.focusNext(id);
  }, [quantityInputs]);
  const scrollToLastStep = useCallback((_index: number, isLast: boolean) => {
    if (isLast) setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
  }, []);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = !!id;

  const { data: recipes, create } = useRecipes();
  const { data: ingredients, create: createIngredient } = useIngredients();
  const { store } = useAuth();
  const { canWrite } = usePreviewWriteGuard();
  // 예상 원가·마진율·재료 단가는 파트타이머에게만 숨긴다(권한 표 2026-12-03)
  const { canSeeCost } = useStorePermissions();
  // 단가는 서버가 파트타이머에게는 주지 않는다(20261202190000). 재료 목록에는 단가가 없어 따로 받아 붙인다.
  const { prices, ready: pricesReady, failed: pricesFailed } = useIngredientPrices(canSeeCost);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [showCustomCat, setShowCustomCat] = useState(false);
  const [sellingPrice, setSellingPrice] = useState('');

  const existingCategories = useMemo(() => {
    return Array.from(new Set(recipes.filter(r => r.category !== '기타').map(r => r.category))).sort();
  }, [recipes]);
  const [items, setItems] = useState<RecipeIngredientForm[]>([]);
  const [originalStoreId, setOriginalStoreId] = useState<string | null>(null);
  const [original, setOriginal] = useState<{ name: string; category: string; sellingPrice: string; itemsKey: string } | null>(null);
  // S07: 완성 사진·잔/그릇 설명·만드는 법(20261202171000). 고치기에서는 저장된 값과 비교한다.
  const [details, setDetails] = useState<RecipeDetailsDraft>(emptyRecipeDetailsDraft);
  const [savedDetails, setSavedDetails] = useState<{ photoPath: string | null; servingNote: string; steps: string[] }>({ photoPath: null, servingNote: '', steps: [] });
  const savedPhoto = useRecipePhotoUrls(useMemo(() => [savedDetails.photoPath], [savedDetails.photoPath]));
  const detailsDirty = recipeDetailsChanged(details, savedDetails);
  const [loading, setLoading] = useState(isEdit);
  const [submitting, setSubmitting] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  // 새 식자재 인라인 등록
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  // 개수 재고의 "개당 용량" 입력 (레시피에서 g/mL로 쓰기 위함)
  const [volumeTarget, setVolumeTarget] = useState<Ingredient | null>(null);
  const [volInput, setVolInput] = useState('');
  const [volUnit, setVolUnit] = useState<'g' | 'mL'>('g');
  const [savingVol, setSavingVol] = useState(false);

  async function handleSaveVolume() {
    if (!volumeTarget) return;
    const v = parseFloat(volInput);
    if (!v || v <= 0) {
      Alert.alert('입력 오류', '개당 용량을 올바르게 입력해주세요.');
      return;
    }
    setSavingVol(true);
    try {
      if (!canWrite()) return;
      const updated = await updateIngredient(volumeTarget.id, { unit_volume: v, unit_volume_unit: volUnit });
      // 해당 재료의 ingredient를 갱신하고 입력 단위를 용량 단위로 전환
      setItems(prev =>
        prev.map(i => (i.ingredient.id === updated.id ? { ...i, ingredient: updated, unit: volUnit } : i))
      );
      setVolumeTarget(null);
      setVolInput('');
    } catch (e: any) {
      Alert.alert('오류', getErrorMessage(e));
    } finally {
      setSavingVol(false);
    }
  }

  useEffect(() => {
    if (isEdit) {
      loadOriginalRecipe();
    }
  }, [id]);

  const isDirty = isEdit
    ? !!original && (
        name !== original.name
        || category !== original.category
        || sellingPrice !== original.sellingPrice
        || itemsKey(items) !== original.itemsKey
        || detailsDirty
      )
    : (name.trim().length > 0 || sellingPrice.trim().length > 0 || items.length > 0 || detailsDirty);
  const bypassLeaveGuard = useConfirmLeave(isDirty, {
    message: isEdit ? '지금 나가면 수정한 레시피 내용이 저장되지 않아요.' : '지금 나가면 입력한 레시피 내용이 저장되지 않아요.',
  });

  async function loadOriginalRecipe() {
    if (!id) return;
    try {
      const data = await getRecipeById(id);
      if (data.store_id !== store?.id) throw new Error('현재 매장의 레시피가 아니에요.');
      setOriginalStoreId(data.store_id);
      setName(data.name);
      setCategory(data.category);
      setSellingPrice(String(data.selling_price));
      const loadedItems = data.recipe_ingredients.map(ri => ({
        ingredient: ri.ingredient!,
        quantity: String(ri.quantity),
        unit: ri.unit ?? ri.ingredient!.unit,
      }));
      setItems(loadedItems);
      const loadedDetails = recipeDetailsOf(data);
      setSavedDetails({ photoPath: loadedDetails.photo_path, servingNote: loadedDetails.serving_note ?? '', steps: loadedDetails.steps });
      setDetails({ photo: { kind: 'keep' }, servingNote: loadedDetails.serving_note ?? '', steps: loadedDetails.steps.length ? loadedDetails.steps : [''] });
      setOriginal({
        name: data.name, category: data.category,
        sellingPrice: String(data.selling_price), itemsKey: itemsKey(loadedItems),
      });
    } catch (e: any) {
      Alert.alert('오류', '레시피 정보를 불러오는데 실패했습니다.');
      bypassLeaveGuard();
      router.back();
    } finally {
      setLoading(false);
    }
  }

  const pricedItems = useMemo(() => canSeeCost
    ? items.map(item => ({ ...item, ingredient: applyIngredientPrices(item.ingredient, prices) }))
    : items, [items, prices, canSeeCost]);
  const costKnown = pricedItems.length > 0 && pricedItems.every(item => item.ingredient.last_price != null);
  const cost = useMemo(() => {
    return pricedItems.reduce((sum, item) => {
      const qty = parseFloat(item.quantity) || 0;
      return sum + recipeLineCost(qty, item.unit, item.ingredient);
    }, 0);
  }, [pricedItems]);

  const marginRate = useMemo(() => {
    const sp = parseFloat(sellingPrice) || 0;
    if (sp <= 0) return 0;
    return ((sp - cost) / sp) * 100;
  }, [sellingPrice, cost]);

  function getMarginColor(): string {
    if (!costKnown || !(parseFloat(sellingPrice) > 0)) return Colors.gray600;
    if (marginRate >= 60) return Colors.success;
    if (marginRate >= 30) return Colors.warning;
    return Colors.danger;
  }
  const marginColor = getMarginColor();

  async function handleCreateIngredient() {
    if (!newName.trim() || !newUnit.trim()) {
      Alert.alert('입력 오류', '식자재명과 단위를 입력해주세요.');
      return;
    }
    if (!store) return;
    setSavingNew(true);
    try {
      if (!canWrite()) return;
      const created = await createIngredient({
        store_id: store.id,
        name: newName.trim(),
        unit: newUnit.trim(),
        // 단가를 볼 수 없는 역할은 단가를 적지 않는다(모름으로 두고 매입·관리자가 채움).
        // 빈칸·숫자가 아닌 값은 '모름'(null), 0원과 구분한다.
        last_price: canSeeCost ? parsePriceOrNull(newPrice) : null,
        category: '기타',
        current_stock: 0,
        min_stock: 0,
      });
      setItems(prev => [...prev, { ingredient: created, quantity: '1', unit: created.unit }]);
      focusAfterPicker.current = created.id;
      setNewName(''); setNewUnit(''); setNewPrice('');
      setShowNewForm(false);
      setShowPicker(false);
    } catch (e: any) {
      Alert.alert('오류', getErrorMessage(e));
    } finally {
      setSavingNew(false);
    }
  }

  const addIngredient = useCallback((ingredient: Ingredient) => {
    const alreadyAdded = items.some(i => i.ingredient.id === ingredient.id);
    if (!alreadyAdded) {
      setItems(prev => [...prev, { ingredient, quantity: '1', unit: ingredient.unit }]);
    }
    setShowPicker(false);
    const asksVolume = !alreadyAdded && ingredient.unit === '개' && !ingredient.unit_volume;
    // 개당 용량을 묻는 창이 뜨면 그 창 칸이 먼저다. 아니면 시트가 닫힌 뒤 사용량 칸으로 커서를 옮긴다.
    focusAfterPicker.current = asksVolume ? null : ingredient.id;
    // 개수 재고인데 개당 용량이 아직 없으면 입력 유도 (g/mL로 원가 환산 가능하게)
    if (asksVolume) {
      setVolumeTarget(ingredient);
      setVolInput('');
      setVolUnit('g');
    }
  }, [items]);

  function removeItem(ingredientId: string) {
    setItems(prev => prev.filter(i => i.ingredient.id !== ingredientId));
  }

  function updateQuantity(ingredientId: string, value: string) {
    setItems(prev =>
      prev.map(i => (i.ingredient.id === ingredientId ? { ...i, quantity: value } : i))
    );
  }

  function updateUnit(ingredientId: string, value: string) {
    setItems(prev =>
      prev.map(i => (i.ingredient.id === ingredientId ? { ...i, unit: value } : i))
    );
  }

  /** 사진·잔 설명·만드는 법 저장. 실패하면 '다시 저장하기'/'나중에 하기'를 묻는다. 나가도 되면 true. */
  async function saveDetailsWithRetry(recipeId: string): Promise<boolean> {
    if (!store || !canWrite()) return false;
    try {
      const photo: RecipePhotoChange = details.photo.kind === 'new'
        ? { kind: 'new', bytes: await prepareRecipePhotoBytes(details.photo.uri) }
        : details.photo;
      const result = await saveRecipeDetails({
        storeId: store.id, recipeId, servingNote: details.servingNote, steps: details.steps,
        photo, previousPhotoPath: savedDetails.photoPath,
      });
      setSavedDetails({ photoPath: result.photoPath, servingNote: details.servingNote, steps: details.steps });
      setDetails(prev => ({ ...prev, photo: { kind: 'keep' } }));
      return true;
    } catch (e) {
      return new Promise<boolean>(resolve => {
        Alert.alert('레시피는 저장했어요', `${getErrorMessage(e, '사진·만드는 법은 저장하지 못했어요.')}\n사진·만드는 법을 다시 저장할까요?`, [
          { text: '나중에 하기', style: 'cancel', onPress: () => resolve(true) },
          { text: '다시 저장하기', onPress: () => { void saveDetailsWithRetry(recipeId).then(resolve); } },
        ], { cancelable: false });
      });
    }
  }

  async function handleSubmit() {
    if (!store || (isEdit && originalStoreId !== store.id)) return;
    if (!name.trim()) {
      Alert.alert('입력 오류', '레시피명을 입력해주세요.');
      return;
    }
    const sp = parseFloat(sellingPrice);
    if (!sp || sp <= 0) {
      Alert.alert('입력 오류', '판매가를 입력해주세요.');
      return;
    }
    if (items.length === 0) {
      Alert.alert('입력 오류', '재료를 1개 이상 추가해주세요.');
      return;
    }

    setSubmitting(true);
    try {
      const ingredientData = items.map(i => ({
        ingredient_id: i.ingredient.id,
        quantity: parseFloat(i.quantity) || 0,
        unit: i.unit,
      }));

      let recipeId: string | undefined;
      if (isEdit && id) {
        if (!canWrite()) return;
        await updateRecipeFull(id, name.trim(), category.trim() || '기타', sp, ingredientData);
        recipeId = id;
      } else {
        recipeId = await create(name.trim(), category.trim() || '기타', sp, ingredientData);
      }
      // 레시피 본문은 저장됐다. 사진·만드는 법은 따로 저장하고, 실패하면 입력을 지키며 다시 저장하게 한다.
      if (recipeId && detailsDirty) {
        const savedTo = recipeId;
        const saved = await saveDetailsWithRetry(savedTo);
        if (!saved) return;
      }
      if (isEdit) Alert.alert('레시피를 고쳤어요');
      bypassLeaveGuard();
      router.back();
    } catch (e: any) {
      Alert.alert('오류', getErrorMessage(e, '작업에 실패했습니다.'));
    } finally {
      setSubmitting(false);
    }
  }

  const pickerExtraData = items;
  const addedIngredientIds = useMemo(() => new Set(items.map(row => row.ingredient.id)), [items]);
  const renderPickerItem = useCallback(({ item }: { item: Ingredient }) => (
    <IngredientPickerRow item={item} already={addedIngredientIds.has(item.id)} onSelect={addIngredient} />
  ), [addedIngredientIds, addIngredient]);

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.actionButton} accessibilityRole="button">
            <Text style={styles.back}>취소</Text>
          </TouchableOpacity>
          <Text style={styles.title}>{isEdit ? '레시피 수정' : '새 레시피'}</Text>
          <View style={styles.actionButton} accessible={false} />
        </View>
        <SkeletonGroup label="레시피 불러오는 중" style={styles.content}>
          {[0, 1, 2, 3].map(i => <View key={i}>
            <Skeleton width={i % 2 ? 56 : 72} height={12} radius={6} style={styles.skeletonLabel} />
            <Skeleton height={46} radius={12} />
          </View>)}
        </SkeletonGroup>
      </SafeAreaView>
    );
  }

  const sellingPriceNum = parseFloat(sellingPrice) || 0;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.actionButton} accessibilityRole="button">
          <Text style={styles.back}>취소</Text>
        </TouchableOpacity>
        <Text style={styles.title}>{isEdit ? '레시피 수정' : '새 레시피'}</Text>
        <TouchableOpacity
          style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
          onPress={handleSubmit}
          disabled={submitting}
        >
          <Text style={styles.submitText}>{submitting ? '저장 중...' : isEdit ? '저장' : '등록'}</Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView ref={scrollRef} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.label}>레시피명</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="예) 아메리카노"
            placeholderTextColor={Colors.gray400}
          />

          <Text style={styles.label}>카테고리</Text>
          <View style={styles.categoryGrid}>
            {existingCategories.map(cat => (
              <TouchableOpacity
                key={cat}
                style={[styles.categoryChip, category === cat && styles.categoryChipActive]}
                onPress={() => { setCategory(cat); setShowCustomCat(false); }}
                accessibilityRole="radio"
                accessibilityState={{ checked: !showCustomCat && category === cat }}
              >
                <Text style={[styles.categoryChipText, category === cat && styles.categoryChipTextActive]}>
                  {cat}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={[
                styles.categoryChip, 
                styles.customCatChip,
                showCustomCat && styles.categoryChipActive
              ]}
              onPress={() => setShowCustomCat(true)}
              accessibilityRole="radio"
              accessibilityState={{ checked: showCustomCat }}
            >
              <AppIcon
                name="add-circle-outline" 
                size={14} 
                color={showCustomCat ? Colors.white : Colors.primary} 
                style={{ marginRight: 4 }}
              />
              <Text style={[styles.categoryChipText, showCustomCat && styles.categoryChipTextActive]}>
                직접 입력
              </Text>
            </TouchableOpacity>
          </View>

          {showCustomCat && (
            <TextInput
              style={[styles.input, { marginTop: 10 }]}
              value={category}
              onChangeText={setCategory}
              placeholder="새 카테고리 이름"
              placeholderTextColor={Colors.gray400}
              autoFocus
            />
          )}

          <Text style={styles.label}>판매가 (원)</Text>
          <TextInput
            style={styles.input}
            value={sellingPrice}
            onChangeText={setSellingPrice}
            placeholder="0"
            placeholderTextColor={Colors.gray400}
            keyboardType="numeric"
          />

          {canSeeCost && <View style={styles.costPreview}>
            <View style={styles.costItem}>
              <Text style={styles.costLabel}>예상 원가</Text>
              <NumericText style={styles.costValue}>{costKnown ? `${Math.round(cost).toLocaleString('ko-KR')}원` : items.length ? '단가 확인 필요' : '재료 미등록'}</NumericText>
            </View>
            <View style={styles.costDivider} />
            <View style={styles.costItem}>
              <Text style={styles.costLabel}>마진율</Text>
              <NumericText style={[styles.costValue, { color: marginColor }]}>
                {costKnown && sellingPriceNum > 0 ? `${marginRate.toFixed(1)}%` : '확인 필요'}
              </NumericText>
            </View>
          </View>}

          <View style={styles.itemsHeader}>
            <Text style={styles.label}>재료</Text>
            {/* 입력 중에 눌러도 키보드가 시트 목록을 가리지 않게 먼저 내린다(handled라 첫 탭이 바로 실행된다). */}
            <TouchableOpacity style={styles.addItemBtn} onPress={() => { Keyboard.dismiss(); setShowPicker(true); }}>
              <Text style={styles.addItemText}>+ 추가</Text>
            </TouchableOpacity>
          </View>

          {items.length === 0 ? (
            <View style={styles.emptyItems}>
              <Text style={styles.emptyItemsText}>재료를 추가해주세요</Text>
            </View>
          ) : (
            items.map(item => (
              <View key={item.ingredient.id} style={styles.recipeItem}>
                <View style={styles.recipeItemLeft}>
                  <Text style={styles.recipeItemName}>{item.ingredient.name}</Text>
                  {canSeeCost && <Text style={styles.recipeItemPrice}>
                    {!pricesReady
                      ? (pricesFailed ? '단가를 못 불러왔어요' : '단가 불러오는 중')
                      : prices.get(item.ingredient.id) != null
                      ? `단가 ${(prices.get(item.ingredient.id) ?? 0).toLocaleString('ko-KR')}원/${item.ingredient.unit}`
                      : '단가 미설정'}
                  </Text>}
                </View>
                <View style={styles.recipeItemRight}>
                  <TextInput
                    ref={quantityInputs.register(item.ingredient.id)}
                    onFocus={event => focusInput(event.currentTarget)}
                    onBlur={blurInput}
                    selectTextOnFocus
                    style={styles.qtyInput}
                    accessibilityLabel={`${item.ingredient.name} 사용량, ${item.unit}`}
                    value={item.quantity}
                    onChangeText={v => updateQuantity(item.ingredient.id, v)}
                    keyboardType="numeric"
                  />
                  {recipeUnitOptionsFor(item.ingredient).length > 1 ? (
                    <View style={styles.unitToggle}>
                      {recipeUnitOptionsFor(item.ingredient).map(u => (
                        <TouchableOpacity
                          key={u}
                          style={[styles.unitToggleChip, item.unit === u && styles.unitToggleChipActive]}
                          onPress={() => updateUnit(item.ingredient.id, u)}
                          accessibilityRole="radio"
                          accessibilityLabel={`${item.ingredient.name} 단위 ${u}`}
                          accessibilityState={{ checked: item.unit === u }}
                        >
                          <Text style={[styles.unitToggleText, item.unit === u && styles.unitToggleTextActive]}>{u}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  ) : (
                    <Text style={styles.unitText}>{item.unit}</Text>
                  )}
                  <TouchableOpacity onPress={() => removeItem(item.ingredient.id)} style={styles.actionButton} accessibilityRole="button" accessibilityLabel={`${item.ingredient.name} 재료 삭제`}>
                    <AppIcon name="close" size={16} color={Colors.gray400} />
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}

          <RecipeDetailsFields value={details} onChange={setDetails} disabled={submitting}
            savedPhotoPath={savedDetails.photoPath} savedPhotoUrl={savedDetails.photoPath ? savedPhoto.urls[savedDetails.photoPath] : undefined}
            savedPhotoFailed={savedPhoto.failed || savedPhoto.settled} onStepFocus={scrollToLastStep} />
        </ScrollView>
      </KeyboardAvoidingView>

      <SheetModal visible={showPicker} onDismiss={onPickerDismissed} onRequestClose={() => { setShowPicker(false); setShowNewForm(false); }}>
        <Pressable accessible={false} style={styles.modalOverlay} onPress={() => { setShowPicker(false); setShowNewForm(false); }}>
          <Pressable accessible={false} accessibilityViewIsModal style={styles.modalSheet} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>식자재 선택</Text>
              <TouchableOpacity onPress={() => { setShowPicker(false); setShowNewForm(false); }} style={styles.actionButton} accessibilityRole="button">
                <Text style={styles.modalClose}>닫기</Text>
              </TouchableOpacity>
            </View>

            {/* 새 식자재 인라인 폼 */}
            {showNewForm ? (
              <View style={styles.newIngredientForm}>
                <TextInput
                  autoFocus
                  style={styles.newInput}
                  value={newName}
                  onChangeText={setNewName}
                  placeholder="식자재명"
                  placeholderTextColor={Colors.gray300}
                />
                <View style={styles.newInputRow}>
                  <TextInput
                    style={[styles.newInput, { flex: 1 }]}
                    value={newUnit}
                    onChangeText={setNewUnit}
                    placeholder="단위 (g, ml…)"
                    placeholderTextColor={Colors.gray300}
                  />
                  {canSeeCost && <TextInput
                    style={[styles.newInput, { flex: 1 }]}
                    value={newPrice}
                    onChangeText={setNewPrice}
                    placeholder="단가 (원)"
                    placeholderTextColor={Colors.gray300}
                    keyboardType="numeric"
                  />}
                </View>
                <View style={styles.newInputRow}>
                  <TouchableOpacity
                    style={styles.newCancelBtn}
                    onPress={() => setShowNewForm(false)}
                  >
                    <Text style={styles.newCancelText}>취소</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.newSaveBtn, savingNew && { opacity: 0.5 }]}
                    onPress={handleCreateIngredient}
                    disabled={savingNew}
                  >
                    {savingNew
                      ? <ActivityIndicator size="small" color={Colors.white} />
                      : <Text style={styles.newSaveText}>등록 후 추가</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.newIngredientBtn}
                onPress={() => setShowNewForm(true)}
              >
                <Text style={styles.newIngredientBtnText}>+ 새 식자재 등록</Text>
              </TouchableOpacity>
            )}

            {ingredients.length === 0 ? (
              <View style={styles.emptyItems}>
                <Text style={styles.emptyItemsText}>등록된 식자재가 없습니다</Text>
              </View>
            ) : (
              <FlatList keyboardShouldPersistTaps="handled"
                initialNumToRender={5}
                maxToRenderPerBatch={10}
                windowSize={5}
                data={ingredients}
                keyExtractor={entityKey}
                extraData={pickerExtraData}
                renderItem={renderPickerItem}
              />
            )}
          </Pressable>
        </Pressable>
      </SheetModal>

      {/* 개당 용량 입력 모달 */}
      <Modal visible={volumeTarget !== null} animationType="fade" transparent>
        <Pressable style={styles.volOverlay} onPress={() => setVolumeTarget(null)}>
          <Pressable style={styles.volSheet} onPress={() => {}}>
            <View style={styles.volHeader}>
              <TouchableOpacity onPress={() => setVolumeTarget(null)} style={styles.actionButton} accessibilityRole="button">
                <Text style={styles.volHeaderCancel}>나중에</Text>
              </TouchableOpacity>
              <Text style={styles.volHeaderTitle}>{volumeTarget?.name} 개당 용량</Text>
              <TouchableOpacity onPress={handleSaveVolume} disabled={savingVol} style={styles.actionButton} accessibilityRole="button" accessibilityLabel="개당 용량 저장" accessibilityState={{ disabled: savingVol, busy: savingVol }}>
                {savingVol
                  ? <ActivityIndicator size="small" color={Colors.primary} />
                  : <Text style={styles.volHeaderSave}>저장</Text>}
              </TouchableOpacity>
            </View>
            <Text style={styles.volDesc}>
              개수로 관리하는 품목이에요. 레시피에서 g·mL로 쓰려면 1개의 용량을 알려주세요.
            </Text>
            <View style={styles.volInputRow}>
              <TextInput
                style={styles.volInput}
                value={volInput}
                onChangeText={setVolInput}
                placeholder="예: 500"
                placeholderTextColor={Colors.gray400}
                keyboardType="numeric"
                autoFocus
              />
              <View style={styles.volUnitToggle}>
                {(['g', 'mL'] as const).map(u => (
                  <TouchableOpacity
                    key={u}
                    style={[styles.volUnitChip, volUnit === u && styles.volUnitChipActive]}
                    onPress={() => setVolUnit(u)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: volUnit === u }}
                  >
                    <Text style={[styles.volUnitText, volUnit === u && styles.volUnitTextActive]}>{u}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  actionButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  container: { flex: 1, backgroundColor: Colors.homeCanvas},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: Colors.homeCanvas,
    borderBottomWidth: 0,
    borderBottomColor: Colors.homeBorder,
  },
  back: { fontSize: 15, color: Colors.primary, fontWeight: '600' },
  title: { fontSize: 22, fontWeight: '700', color: Colors.black, flexShrink: 1 },
  submitBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 14, minHeight: 44, justifyContent: 'center' },
  submitBtnDisabled: { opacity: 0.5 },
  submitText: { color: Colors.white, fontSize: 14, fontWeight: '700' },
  content: { padding: 20, paddingBottom: 40 },
  label: { fontSize: 14, fontWeight: '600', color: Colors.gray700, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: Colors.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: Colors.black, minHeight: 44 },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  categoryChip: {
    minWidth: 44,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    flexDirection: 'row',
    alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  categoryChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  categoryChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.gray600,
  },
  categoryChipTextActive: {
    color: Colors.white,
  },
  customCatChip: {
    borderStyle: 'dashed',
    borderColor: Colors.primary + '80',
    backgroundColor: Colors.tinted,
  },
  costPreview: {
    flexDirection: 'row',
    backgroundColor: Colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    marginTop: 12,
    overflow: 'hidden',
  },
  costItem: { flex: 1, padding: 14, alignItems: 'center' },
  costDivider: { width: 1, backgroundColor: Colors.gray200 },
  costLabel: { fontSize: 13, color: Colors.gray500, marginBottom: 4 },
  costValue: { fontSize: 16, fontWeight: '700', color: Colors.black },
  itemsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  addItemBtn: {
    backgroundColor: Colors.bg,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.pale, minHeight: 44, justifyContent: 'center' },
  addItemText: { fontSize: 13, color: Colors.dark, fontWeight: '600' },
  emptyItems: {
    backgroundColor: Colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    padding: 24,
    alignItems: 'center',
    marginTop: 6,
  },
  emptyItemsText: { color: Colors.gray400, fontSize: 14 },
  recipeItem: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 12,
    backgroundColor: Colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    padding: 12,
    marginTop: 8,
  },
  recipeItemLeft: { minWidth: 0 },
  recipeItemName: { fontSize: 15, fontWeight: '600', color: Colors.black, marginBottom: 2 },
  recipeItemPrice: { fontSize: 13, color: Colors.gray500},
  recipeItemRight: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  qtyInput: {
    fontFamily: Fonts.geistSemiBold, fontVariant: ['tabular-nums'],
    flex: 1,
    backgroundColor: Colors.gray50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.homeBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 14,
    fontWeight: '600',
    color: Colors.black,
    minWidth: 56,
    textAlign: 'right', minHeight: 44 },
  unitText: { fontSize: 13, color: Colors.gray500 },
  unitToggle: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, gap: 4 },
  unitToggleChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: Colors.gray100, minHeight: 44, justifyContent: 'center', minWidth: 44, alignItems: 'center' },
  unitToggleChipActive: { backgroundColor: Colors.primary },
  unitToggleText: { fontSize: 12, color: Colors.gray500, fontWeight: '600' },
  unitToggleTextActive: { color: Colors.white },
  modalOverlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: Colors.homeCanvas,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '70%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray100,
  },
  modalTitle: { fontSize: 17, fontWeight: '700', color: Colors.black },
  modalClose: { fontSize: 15, color: Colors.primary, fontWeight: '600' },
  pickerRow: {
    gap: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray100,
  },
  pickerRowAdded: { opacity: 0.4 },
  pickerName: { flex: 1, fontSize: 15, color: Colors.black, fontWeight: '500' },
  pickerNameAdded: { color: Colors.gray400 },
  pickerUnit: { fontSize: 13, color: Colors.gray500 },
  newIngredientBtn: {
    marginHorizontal: 20, marginVertical: 10,
    paddingVertical: 10, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.primary,
    alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  newIngredientBtnText: { fontSize: 14, fontWeight: '600', color: Colors.primary },
  newIngredientForm: { padding: 20, gap: 8, borderBottomWidth: 1, borderBottomColor: Colors.gray100 },
  newInput: {
    borderWidth: 1, borderColor: Colors.homeBorder, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 9, fontSize: 14,
    color: Colors.black, backgroundColor: Colors.gray50, minHeight: 44 },
  newInputRow: { flexDirection: 'row', gap: 8 },
  newCancelBtn: {
    flex: 1, paddingVertical: 10, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.gray200, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  newCancelText: { fontSize: 14, fontWeight: '600', color: Colors.gray500 },
  newSaveBtn: {
    flex: 2, paddingVertical: 10, borderRadius: 14,
    backgroundColor: Colors.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  newSaveText: { fontSize: 14, fontWeight: '700', color: Colors.white },
  skeletonLabel: { marginTop: 16, marginBottom: 8 },

  volOverlay: { flex: 1, backgroundColor: Colors.overlay, justifyContent: 'center', paddingHorizontal: 20},
  volSheet: { backgroundColor: Colors.white, borderRadius: 24, padding: 20, borderWidth: 1, borderColor: Colors.homeBorder },
  volTitle: { fontSize: 17, fontWeight: '700', color: Colors.black },
  volHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, gap: 10 },
  volHeaderTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: Colors.black },
  volHeaderCancel: { fontSize: 15, fontWeight: '500', color: Colors.gray500 },
  volHeaderSave: { fontSize: 15, fontWeight: '700', color: Colors.primary },
  volDesc: { fontSize: 13, color: Colors.gray500, marginTop: 8, lineHeight: 19 },
  volInputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 18 },
  volInput: {
    fontFamily: Fonts.geistRegular, fontVariant: ['tabular-nums'],
    flex: 1, backgroundColor: Colors.gray50, borderRadius: 12, borderWidth: 1, borderColor: Colors.homeBorder,
    paddingHorizontal: 14, paddingVertical: 11, fontSize: 15, color: Colors.black, minHeight: 44 },
  volUnitToggle: { flexDirection: 'row', gap: 4 },
  volUnitChip: {
    minWidth: 44,
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12,
    borderWidth: 1, borderColor: Colors.gray200, backgroundColor: Colors.gray50, minHeight: 44, justifyContent: 'center' },
  volUnitChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  volUnitText: { fontSize: 14, fontWeight: '600', color: Colors.gray500 },
  volUnitTextActive: { color: Colors.white },
  volActions: { flexDirection: 'row', gap: 10, marginTop: 22 },
  volSkipBtn: {
    flex: 1, paddingVertical: 12, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.gray200, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  volSkipText: { fontSize: 13, fontWeight: '600', color: Colors.gray500 },
  volSaveBtn: { flex: 1, paddingVertical: 12, borderRadius: 14, backgroundColor: Colors.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  volSaveText: { fontSize: 14, fontWeight: '700', color: Colors.white },
});
