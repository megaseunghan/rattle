import { NumericText } from '../../lib/components/ui/NumericText';
import { dailyItemKey, stringKey } from '../../lib/utils/listKeys';
import { useCallback, memo, useMemo } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Redirect, useLocalSearchParams, router, useFocusEffect } from 'expo-router';
import { AppIcon } from '../../lib/icons/AppIcon';
import { Colors } from '../../constants/colors';
import { usePosAnalytics } from '../../lib/hooks/usePosAnalytics';
import { ErrorMessage } from '../../lib/components/ErrorMessage';
import { SkeletonRows } from '../../lib/components/skeleton';
import { DailyItem } from '../../types';

const ItemRow = memo(function ItemRow({ item }: { item: DailyItem }) {
  return (
    <View style={styles.itemRow}>
      <View style={styles.itemLeft}>
        <Text style={styles.itemName}>{item.itemName}</Text>
        {item.categoryName ? (
          <Text style={styles.itemCategory}>{item.categoryName}</Text>
        ) : null}
      </View>
      <View style={styles.itemRight}>
        <NumericText style={styles.itemQty}>{item.quantity}개</NumericText>
        <NumericText style={styles.itemAmount}>{item.totalAmount.toLocaleString('ko-KR')}원</NumericText>
      </View>
    </View>
  );
});

const renderSalesItem = ({ item }: { item: DailyItem }) => <ItemRow item={item} />;
const ItemSeparator = () => <View style={styles.separator} />;

const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;

export default function PosDateScreen() {
  const { date, from, to } = useLocalSearchParams<{ date: string; from: string; to: string }>();
  // 예전 '/pos/new' 같은 날짜가 아닌 주소나 조회 범위가 없는 주소는 매출 화면으로 돌려보낸다.
  if (!DATE_PARAM.test(String(date ?? '')) || !from || !to) return <Redirect href="/pos" />;
  return <PosDateContent date={String(date)} from={String(from)} to={String(to)} />;
}

function PosDateContent({ date, from, to }: { date: string; from: string; to: string }) {

  const {
    items, allItems, categories, activeCategory, setActiveCategory,
    loadingItems, error, fetchItems,
  } = usePosAnalytics();

  useFocusEffect(useCallback(() => {
    if (from && to) {
      fetchItems(String(from), String(to));
    }
  }, [from, to, fetchItems]));

  const totalAmount = useMemo(() => allItems.reduce((sum, i) => sum + i.totalAmount, 0), [allItems]);
  const totalQty = useMemo(() => allItems.reduce((sum, i) => sum + i.quantity, 0), [allItems]);

  const renderCategory = useCallback(({ item: cat }: { item: string }) => (
    <TouchableOpacity
      style={[styles.filterChip, activeCategory === cat && styles.filterChipActive]}
      onPress={() => setActiveCategory(cat)}
      activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={`${cat || '미분류'} 분류`} accessibilityState={{ selected: activeCategory === cat }}
    >
      <Text style={[styles.filterChipText, activeCategory === cat && styles.filterChipTextActive]}>
        {cat || '미분류'}
      </Text>
    </TouchableOpacity>
  ), [activeCategory, setActiveCategory]);

  if (error) return <ErrorMessage message={error} onRetry={() => fetchItems(String(from), String(to))} />;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="뒤로가기">
          <AppIcon name="chevron-back" size={24} color={Colors.black} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <NumericText style={styles.headerDate}>{date}</NumericText>
          <NumericText style={styles.headerSub}>{totalQty}개 · {totalAmount.toLocaleString('ko-KR')}원</NumericText>
        </View>
        <View style={{ width: 44 }} />
      </View>

      {/* 카테고리 필터 */}
      {categories.length > 1 && (
        <View style={styles.filterBar}>
          <FlatList keyboardShouldPersistTaps="handled"
            initialNumToRender={5}
            maxToRenderPerBatch={10}
            windowSize={5}
            horizontal
            showsHorizontalScrollIndicator={false}
            data={categories}
            keyExtractor={stringKey}
            contentContainerStyle={styles.filterContent}
            extraData={activeCategory}
            renderItem={renderCategory}
          />
        </View>
      )}

      {loadingItems
        ? <View style={styles.list}><SkeletonRows count={7} avatar={false} label="판매 품목 불러오는 중" /></View>
        : (
          <FlatList keyboardShouldPersistTaps="handled"
            initialNumToRender={5}
            maxToRenderPerBatch={10}
            windowSize={5}
            data={items}
            keyExtractor={dailyItemKey}
            contentContainerStyle={styles.list}
            renderItem={renderSalesItem}
            ListEmptyComponent={
              <Text style={styles.emptyText}>판매 내역이 없습니다.</Text>
            }
            ItemSeparatorComponent={ItemSeparator}
          />
        )
      }
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.homeCanvas },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 12, backgroundColor: Colors.homeCanvas,
  },
  backBtn: { width: 44, height: 44, justifyContent: 'center' },
  headerCenter: { flex: 1, alignItems: 'center' },
  headerDate: { fontSize: 22, fontWeight: '700', color: Colors.black },
  headerSub: { textAlign: 'center', fontSize: 12, color: Colors.gray500, marginTop: 2 },
  filterBar: { backgroundColor: Colors.homeCanvas },
  filterContent: { paddingHorizontal: 20, paddingVertical: 10, gap: 8, flexDirection: 'row' },
  filterChip: {
    paddingHorizontal: 14, minHeight: 44, justifyContent: 'center', borderRadius: 20,
    borderWidth: 1, borderColor: Colors.gray200, backgroundColor: Colors.white,
  },
  filterChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  filterChipText: { fontSize: 13, fontWeight: '600', color: Colors.gray500 },
  filterChipTextActive: { color: Colors.white },
  list: {
    margin: 20, paddingHorizontal: 16,
    backgroundColor: Colors.white, borderRadius: 20,
    borderWidth: 1, borderColor: Colors.homeBorder,
  },
  itemRow: {
    flexWrap: 'wrap', rowGap: 8,
    paddingVertical: 14,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  itemLeft: { flex: 1, minWidth: 0, marginRight: 12 },
  itemName: { fontSize: 15, fontWeight: '600', color: Colors.black },
  itemCategory: { fontSize: 12, color: Colors.gray400, marginTop: 2 },
  itemRight: { maxWidth: '100%', marginLeft: 'auto', alignItems: 'flex-end', gap: 2 },
  itemQty: { fontSize: 13, color: Colors.gray500 },
  itemAmount: { fontSize: 15, fontWeight: '700', color: Colors.black },
  separator: { height: 0.5, backgroundColor: Colors.gray100 },
  emptyText: { textAlign: 'center', color: Colors.gray400, paddingVertical: 40 },
});
