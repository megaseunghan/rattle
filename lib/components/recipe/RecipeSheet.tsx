/* design-system: S07 v2 확정(2026-11-30) — 레시피 시트: 완성 사진 → 이름·카테고리 → 잔/그릇 설명 → 재료(1잔) → 만드는 법 번호 단계
 * → 판매가·원가·마진율('확인 필요', 파트타이머에게는 숨김) → (정규직 이상) 레시피 고치기·지우기(권한 표 2026-12-03). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { TitledSheet } from '../ui/TitledSheet';
import { RecipePhoto } from './RecipePhoto';
import { formatQuantity } from '../../utils/stockCheck';
import { recipeDetailsOf } from '../../types/stockRecipe';
import type { RecipeWithIngredients } from '../../services/recipes';

export interface RecipeSheetProps {
  recipe: RecipeWithIngredients | null;
  photoUrl: string | undefined;
  photoFailed: boolean;
  /** 사장·점장: 판매가·원가·마진율 */
  showCost: boolean;
  canEdit: boolean;
  canDelete: boolean;
  deleting: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onEdit: (recipe: RecipeWithIngredients) => void;
  onDelete: (recipe: RecipeWithIngredients) => void;
}

/** 재료 묶음 단위: 음료는 1잔, 메뉴는 1인분, 그 밖(소스·베이스 등)은 한 번 만들 때. */
export function servingUnitLabel(category: string): string {
  if (category.includes('음료')) return '1잔';
  if (category.includes('메뉴')) return '1인분';
  return '한 번 만들 때';
}

const won = (value: number) => `${formatQuantity(Math.round(value))}원`;

function CostBlock({ recipe }: { recipe: RecipeWithIngredients }) {
  const costKnown = recipe.cost != null && recipe.recipe_ingredients.length > 0;
  const hasPrice = recipe.selling_price > 0;
  const values: [string, string, boolean][] = hasPrice
    ? [
      ['판매가', won(recipe.selling_price), true],
      ['원가', costKnown ? won(recipe.cost!) : '확인 필요', costKnown],
      ['마진율', costKnown && recipe.margin_rate != null ? `${recipe.margin_rate.toFixed(1)}%` : '확인 필요', costKnown && recipe.margin_rate != null],
    ]
    : [['한 번 만들 때 원가', costKnown ? won(recipe.cost!) : '확인 필요', costKnown]];
  return <View style={s.cost}>
    <Text style={s.costKey}>파트타이머에게는 안 보여요</Text>
    <View style={s.costRow}>
      {values.map(([label, value, known]) => <View key={label} style={s.costCell} accessible accessibilityLabel={`${label} ${value}`}>
        <Text style={s.costLabel}>{label}</Text>
        <Text style={[s.costValue, !known && s.costUnknown]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{value}</Text>
      </View>)}
    </View>
  </View>;
}

export function RecipeSheet(props: RecipeSheetProps) {
  const { recipe, photoUrl, photoFailed, showCost, canEdit, canDelete, deleting, onClose, onDismiss, onEdit, onDelete } = props;
  const details = recipe ? recipeDetailsOf(recipe) : null;
  return <TitledSheet visible={!!recipe} title="" onClose={onClose} onDismiss={onDismiss}>
    {recipe && details && <View style={s.body}>
      <RecipePhoto path={details.photo_path} url={photoUrl} failed={photoFailed} style={s.photo} />
      <View style={s.head}>
        <Text style={s.name} accessibilityRole="header">{recipe.name}</Text>
        <Text style={s.category}>{recipe.category}</Text>
      </View>
      {details.serving_note && <Text style={s.serving}>{details.serving_note}</Text>}

      <View style={s.section}>
        <Text style={s.sectionTitle}>재료</Text>
        <Text style={s.sectionSub}>{servingUnitLabel(recipe.category)}</Text>
      </View>
      {recipe.recipe_ingredients.length ? recipe.recipe_ingredients.map((line, index) => <View key={line.id ?? index}
        style={[s.ingredient, index < recipe.recipe_ingredients.length - 1 && s.line]} accessible
        accessibilityLabel={`${line.ingredient?.name ?? '지워진 재료'} ${formatQuantity(line.quantity)}${line.unit}`}>
        <Text style={s.ingredientName} numberOfLines={2}>{line.ingredient?.name ?? '지워진 재료'}</Text>
        <Text style={s.ingredientQty}>{formatQuantity(line.quantity)}{line.unit}</Text>
      </View>) : <Text style={s.muted}>아직 재료를 적지 않았어요.</Text>}

      <View style={s.section}><Text style={s.sectionTitle}>만드는 법</Text></View>
      {details.steps.length ? details.steps.map((step, index) => <View key={index} style={s.step}
        accessible accessibilityLabel={`${index + 1}단계, ${step}`}>
        <View style={s.stepNo}><Text style={s.stepNoText}>{index + 1}</Text></View>
        <Text style={s.stepText}>{step}</Text>
      </View>) : <Text style={s.muted}>아직 만드는 법을 적지 않았어요.</Text>}

      {showCost && <CostBlock recipe={recipe} />}

      {(canEdit || canDelete) && <View style={s.actions}>
        {canEdit && <Pressable onPress={() => onEdit(recipe)} disabled={deleting} accessibilityRole="button"
          accessibilityHint="레시피 고치기 화면으로 가요" style={({ pressed }) => [s.action, pressed && s.pressed]}>
          <Text style={s.actionText}>레시피 고치기</Text>
        </Pressable>}
        {canDelete && <Pressable onPress={() => onDelete(recipe)} disabled={deleting} accessibilityRole="button"
          accessibilityState={{ busy: deleting, disabled: deleting }} style={({ pressed }) => [s.action, pressed && s.pressed]}>
          <Text style={[s.actionText, s.deleteText]}>{deleting ? '지우는 중…' : '레시피 지우기'}</Text>
        </Pressable>}
      </View>}
    </View>}
  </TitledSheet>;
}

const s = StyleSheet.create({
  body: { paddingBottom: 8 },
  photo: { aspectRatio: 16 / 10, borderRadius: 18, marginBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 8 },
  name: { fontFamily: Fonts.wantedBold, fontSize: 22, lineHeight: 30, color: Colors.black },
  category: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500 },
  serving: { marginTop: 4, fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 22, color: Colors.gray600 },
  section: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 22, marginBottom: 4 },
  sectionTitle: { fontFamily: Fonts.wantedBold, fontSize: 16, color: Colors.black },
  sectionSub: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500 },
  ingredient: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.gray200 },
  ingredientName: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedRegular, fontSize: 15, color: Colors.black },
  ingredientQty: { fontFamily: Fonts.geistSemiBold, fontSize: 15, color: Colors.black, fontVariant: ['tabular-nums'] },
  step: { flexDirection: 'row', gap: 10, paddingVertical: 6 },
  stepNo: { width: 24, height: 24, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  stepNoText: { fontFamily: Fonts.geistSemiBold, fontSize: 13, color: Colors.gray700 },
  stepText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 23, color: Colors.gray800 },
  muted: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, paddingVertical: 8 },
  cost: { marginTop: 22, padding: 16, borderRadius: 16, backgroundColor: Colors.gray50 },
  costKey: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500, marginBottom: 10 },
  costRow: { flexDirection: 'row', gap: 12 },
  costCell: { flex: 1, minWidth: 0, gap: 4 },
  costLabel: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray600 },
  costValue: { fontFamily: Fonts.geistSemiBold, fontSize: 17, color: Colors.black },
  costUnknown: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.gray500 },
  actions: { flexDirection: 'row', marginTop: 20, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.gray200 },
  action: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  actionText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.action },
  deleteText: { color: Colors.negative },
  pressed: { backgroundColor: Colors.gray50 },
});
