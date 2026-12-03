import { getErrorMessage, UserFacingError } from '../../lib/utils/error';
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Alert, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, useFocusEffect } from 'expo-router';
import { AppIcon } from '../../lib/icons/AppIcon';
import { Colors } from '../../constants/colors';
import { NumericText } from '../../lib/components/ui/NumericText';
import { getRecipeById, deleteRecipe } from '../../lib/services/recipes';
import { useAuth } from '../../lib/contexts/AuthContext';
import { useStorePermissions } from '../../lib/hooks/useStorePermissions';
import { Skeleton, SkeletonGroup } from '../../lib/components/skeleton';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { RecipeWithIngredients } from '../../lib/services/recipes';
import { recipeLineCost } from '../../lib/utils/unit';

export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store } = useAuth();
  const { canReadRecipes, canManageRecipes, canSeeCost } = useStorePermissions();
  const [recipe, setRecipe] = useState<RecipeWithIngredients | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const deleteAccess = useRef({ allowed: false, storeId: store?.id, id });
  deleteAccess.current = { allowed: canManageRecipes, storeId: store?.id, id };
  const loadRequest = useRef(0);
  const loadRecipe = useCallback(async () => {
    const request = ++loadRequest.current;
    if (!canReadRecipes || !store) return;
    try {
      setLoading(true);
      setError(null);
      // 원가·재료 줄 단가는 파트타이머가 아닐 때만 받는다(서버도 막음).
      const data = await getRecipeById(id, { includeCost: canSeeCost });
      if (request !== loadRequest.current) return;
      if (data.store_id !== store.id) throw new UserFacingError('현재 매장의 레시피가 아니에요.');
      setRecipe(data);
    } catch (e: any) {
      if (request === loadRequest.current) setError(getErrorMessage(e));
    } finally {
      if (request === loadRequest.current) setLoading(false);
    }
  }, [id, store?.id, canReadRecipes, canSeeCost]);

  useFocusEffect(useCallback(() => {
    void loadRecipe();
    return () => { loadRequest.current += 1; };
  }, [loadRecipe]));

  async function handleDelete() {
    if (!canManageRecipes || recipe?.store_id !== store?.id) return;
    Alert.alert('레시피 삭제', `"${recipe?.name}" 레시피를 삭제하시겠습니까?`, [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: async () => {
          if (!deleteAccess.current.allowed || deleteAccess.current.id !== id || deleteAccess.current.storeId !== recipe?.store_id) return;
          try {
            setSaving(true);
            await deleteRecipe(id, recipe?.photo_path);
            router.back();
          } catch (e: any) {
            Alert.alert('삭제 실패', getErrorMessage(e));
          } finally {
            setSaving(false);
          }
        }
      }
    ]);
  }

  if (!canReadRecipes) return <ErrorMessage message="매장을 선택한 뒤 레시피를 열어 주세요." />;
  if (loading) return <SafeAreaView style={styles.container}>
    <View style={styles.header}>
      <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="뒤로가기">
        <AppIcon name="chevron-back" size={24} color={Colors.black} />
      </TouchableOpacity>
      <Text style={styles.title}>레시피 상세</Text>
      <View style={styles.editBtn} accessible={false} />
    </View>
    <SkeletonGroup label="레시피 불러오는 중" style={styles.scroll}>
      <View style={styles.card}>
        <View style={styles.recipeHeader}>
          <View style={styles.recipeNameBlock}><Skeleton width="60%" height={20} /><Skeleton width="30%" height={12} radius={6} style={styles.skeletonGap} /></View>
          <Skeleton width={84} height={28} radius={14} />
        </View>
        <View style={styles.divider} />
        <View style={styles.statsRow}>
          {[0, 1, 2].map(i => <View key={i} style={styles.statBox}><Skeleton width="50%" height={10} radius={6} /><Skeleton width="80%" height={18} style={styles.skeletonGap} /></View>)}
        </View>
      </View>
      <View style={[styles.card, styles.skeletonCard]}>
        {[0, 1, 2, 3].map(i => <Skeleton key={i} width={i % 2 ? '72%' : '88%'} height={14} style={i > 0 ? styles.skeletonGap : undefined} />)}
      </View>
    </SkeletonGroup>
  </SafeAreaView>;
  if (error || !recipe) return <ErrorMessage message={error || '레시피를 찾을 수 없습니다.'} onRetry={loadRecipe} />;

  const cost = recipe.cost;
  const costKnown = cost != null && recipe.recipe_ingredients.length > 0 && recipe.recipe_ingredients.every(ri => ri.ingredient !== null && ri.ingredient.last_price != null);
  const marginRate = costKnown && recipe.selling_price > 0 ? (recipe.selling_price - cost) / recipe.selling_price * 100 : null;
  const marginColor = !costKnown || marginRate === null ? Colors.gray600 : marginRate >= 60
    ? Colors.success
    : (marginRate ?? 0) >= 30
    ? Colors.warning
    : Colors.danger;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="뒤로가기">
          <AppIcon name="chevron-back" size={24} color={Colors.black} />
        </TouchableOpacity>
        <Text style={styles.title}>레시피 상세</Text>
        {canManageRecipes && recipe.store_id === store?.id ? <TouchableOpacity
          onPress={() => router.push({ pathname: '/recipes/new', params: { id } })}
          style={styles.editBtn}
        >
          <Text style={styles.editText}>수정</Text>
        </TouchableOpacity> : <View style={styles.editBtn} accessible={false} />}
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <View style={styles.card}>
          <View style={styles.recipeHeader}>
            <View style={styles.recipeNameBlock}>
              <Text style={styles.recipeName}>{recipe.name}</Text>
              <Text style={styles.recipeCategory}>{recipe.category}</Text>
            </View>
            {/* 판매가·원가·마진은 파트타이머에게만 숨김(권한 표 2026-12-03) */}
            {canSeeCost && <View style={styles.priceBadge}>
              <NumericText style={styles.priceValue}>{recipe.selling_price.toLocaleString()}원</NumericText>
            </View>}
          </View>

          {canSeeCost && <View style={styles.divider} />}

          {canSeeCost && <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>원가</Text>
              <NumericText style={styles.statValue}>{costKnown ? `${cost.toLocaleString()}원` : '확인 필요'}</NumericText>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>마진</Text>
              <NumericText style={styles.statValue}>{costKnown ? `${(recipe.selling_price - cost).toLocaleString()}원` : '확인 필요'}</NumericText>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statLabel}>마진율</Text>
              <NumericText style={[styles.statValue, { color: marginColor }]}>{costKnown && marginRate !== null ? `${marginRate.toFixed(1)}%` : '확인 필요'}</NumericText>
            </View>
          </View>}
        </View>

        <Text style={styles.sectionTitle}>재료 목록</Text>
        {recipe.recipe_ingredients.length === 0 && <Text style={styles.statLabel}>{!canSeeCost ? '아직 재료를 적지 않았어요.' : canManageRecipes ? '등록된 재료가 없어 원가와 마진을 계산할 수 없어요. 수정에서 재료를 추가해주세요.' : '등록된 재료가 없어 원가와 마진을 계산할 수 없어요.'}</Text>}
        <View style={styles.ingredientsCard}>
          {recipe.recipe_ingredients.map((ri, idx) => (
            <View key={idx} style={[styles.riRow, idx > 0 && styles.riBorder]}>
              <View style={styles.riLeft}>
                <Text style={styles.riName}>{ri.ingredient?.name ?? '재료 확인 필요'}</Text>
                <Text style={styles.riQuantity}>{ri.quantity}{ri.unit}</Text>
              </View>
              {canSeeCost && <View style={styles.riRight}>
                <NumericText style={styles.riCost}>
                  {ri.ingredient && ri.ingredient.last_price != null ? `${recipeLineCost(ri.quantity, ri.unit ?? ri.ingredient.unit, ri.ingredient).toLocaleString(undefined, { maximumFractionDigits: 0 })}원` : '확인 필요'}
                </NumericText>
              </View>}
            </View>
          ))}
        </View>

        {canManageRecipes && recipe.store_id === store?.id && (
          <View style={styles.deleteContainer}>
            <TouchableOpacity style={styles.deleteBtn} onPress={handleDelete} disabled={saving}>
              {saving ? <ActivityIndicator size="small" color={Colors.danger} /> : <Text style={styles.deleteBtnText}>레시피 삭제</Text>}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas},
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 12, backgroundColor: Colors.homeCanvas, borderBottomWidth: 0, borderBottomColor: Colors.homeBorder },
  backBtn: { width: 44, height: 44, justifyContent: 'center' },
  editBtn: { width: 44, height: 44, justifyContent: 'center', alignItems: 'flex-end' },
  editText: { fontSize: 15, fontWeight: '600', color: Colors.primary },
  title: { fontSize: 22, fontWeight: '700', color: Colors.black, flexShrink: 1 },
  scroll: { padding: 20, paddingBottom: 48 },
  skeletonGap: { marginTop: 8 },
  skeletonCard: { marginTop: 16 },
  card: {
    backgroundColor: Colors.white, borderRadius: 24, padding: 20,
    borderWidth: 1, borderColor: Colors.homeBorder, marginBottom: 24,
  },
  recipeHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  recipeNameBlock: { flex: 1 },
  recipeName: { fontSize: 20, fontWeight: '800', color: Colors.black, marginBottom: 4 },
  recipeCategory: { fontSize: 14, color: Colors.gray500 },
  priceBadge: { flexShrink: 0, backgroundColor: Colors.primary + '15', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  priceValue: { fontSize: 16, fontWeight: '700', color: Colors.primary },
  divider: { height: 1, backgroundColor: Colors.gray100, marginVertical: 20 },
  statsRow: { flexDirection: 'row', gap: 12 },
  statBox: { flex: 1, alignItems: 'center' },
  statLabel: { fontSize: 13, color: Colors.gray500, marginBottom: 4 },
  statValue: { fontSize: 16, fontWeight: '700', color: Colors.black },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: Colors.black, marginBottom: 12 },
  ingredientsCard: {
    backgroundColor: Colors.white, borderRadius: 20,
    borderWidth: 1, borderColor: Colors.homeBorder, overflow: 'hidden',
  },
  riRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: 16 },
  riBorder: { borderTopWidth: 1, borderTopColor: Colors.gray100 },
  riLeft: { flex: 1 },
  riName: { fontSize: 15, fontWeight: '600', color: Colors.black, marginBottom: 2 },
  riQuantity: { fontVariant: ['tabular-nums'], fontSize: 13, color: Colors.gray500 },
  riRight: { flexShrink: 1, alignItems: 'flex-end' },
  riCost: { fontSize: 15, fontWeight: '700', color: Colors.black },
  deleteContainer: { marginTop: 40, alignItems: 'center' },
  deleteBtn: {
    paddingVertical: 12, paddingHorizontal: 40, borderRadius: 14,
    borderWidth: 1, borderColor: Colors.danger, minHeight: 44, justifyContent: 'center' },
  deleteBtnText: { color: Colors.danger, fontSize: 15, fontWeight: '600' },
});
