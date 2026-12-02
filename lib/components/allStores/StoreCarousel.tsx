/**
 * S09 맨 위 카드 좌우 넘기기(전체 매장 → 매장별). 카드마다 영업이익·비교 한 줄·막대·글 안내.
 * 넘기는 동안 탭 페이저를 잠근다(홈 손익 칸과 같은 방식). 매장 5곳 이하일 때만 점을 보인다(질문함 #17).
 */
import { forwardRef, useContext, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle, Type } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { TabPagerContext } from '../../contexts/TabPagerContext';
import { Skeleton } from '../skeleton';
import { NumericText } from '../ui/NumericText';
import { SentenceText } from './AllStoresParts';
import { manShort, wonText, type Cell, type Sentence, type SeriesItem } from './allStoresModel';

export const DOTS_MAX_STORES = 5;

export interface CarouselPage {
  key: string;
  name: string;
  cell: Cell;
  comparison: Sentence | null;
  bars: { item: SeriesItem; cell: Cell }[];
  sentences: Sentence[];
}

export interface StoreCarouselHandle { goTo: (index: number) => void }

interface Props {
  pages: CarouselPage[];
  index: number;
  loading: boolean;
  onIndex: (index: number) => void;
  onBar: (item: SeriesItem) => void;
}

function usePagerLock() {
  const pager = useContext(TabPagerContext);
  const lock = pager?.setPagerGestureActive ?? pager?.setAlertGestureActive;
  const owner = useId();
  useEffect(() => () => lock?.(owner, false, true), [lock, owner]);
  return useMemo(() => ({ on: () => lock?.(owner, true), off: () => lock?.(owner, false, true) }), [lock, owner]);
}

export const StoreCarousel = forwardRef<StoreCarouselHandle, Props>(function StoreCarousel({ pages, index, loading, onIndex, onBar }, ref) {
  const scroll = useRef<ScrollView>(null);
  const [width, setWidth] = useState(0);
  const target = useRef<number | null>(null);
  const lock = usePagerLock();
  const storeCount = pages.length - 1;

  useImperativeHandle(ref, () => ({
    goTo: (next: number) => { target.current = next; onIndex(next); scroll.current?.scrollTo({ x: next * width, animated: true }); },
  }), [width, onIndex]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!width) return;
    const page = Math.round(event.nativeEvent.contentOffset.x / width);
    if (target.current != null) { if (page === target.current) target.current = null; return; }
    if (page !== index && page >= 0 && page < pages.length) onIndex(page);
  };

  return <View>
    <ScrollView ref={scroll} horizontal pagingEnabled showsHorizontalScrollIndicator={false} scrollEventThrottle={16}
      onLayout={event => {
        const next = event.nativeEvent.layout.width;
        if (next !== width) { setWidth(next); requestAnimationFrame(() => scroll.current?.scrollTo({ x: index * next, animated: false })); }
      }}
      onScroll={onScroll} onScrollBeginDrag={lock.on} onScrollEndDrag={lock.off}
      onMomentumScrollEnd={() => { target.current = null; lock.off(); }} onTouchEnd={lock.off} onTouchCancel={lock.off}
      accessibilityLabel="매장 넘기기, 좌우로 밀어 매장을 바꿔요" testID="store-carousel">
      {pages.map((page, i) => <View key={page.key} style={{ width: width || undefined }}>
        <PageCard page={page} position={`${i + 1} / ${pages.length}`} loading={loading} onBar={onBar} />
      </View>)}
    </ScrollView>
    {storeCount <= DOTS_MAX_STORES && pages.length > 1 && <View style={styles.dots} accessibilityRole="tablist" accessibilityLabel="매장 고르기">
      {pages.map((page, i) => <Pressable key={page.key} accessibilityRole="tab" accessibilityLabel={page.name} accessibilityState={{ selected: i === index }}
        hitSlop={{ top: 8, bottom: 8, left: 11, right: 11 }} onPress={() => { target.current = i; onIndex(i); scroll.current?.scrollTo({ x: i * width, animated: true }); }} style={styles.dotButton}>
        <View style={[styles.dot, i === index && styles.dotOn]} />
      </Pressable>)}
    </View>}
  </View>;
});

function PageCard({ page, position, loading, onBar }: { page: CarouselPage; position: string; loading: boolean; onBar: (item: SeriesItem) => void }) {
  const profit = page.cell.profit;
  return <View style={styles.card} accessible={false} testID={`store-card-${page.key}`}>
    <View style={styles.head}><Text style={styles.name} numberOfLines={1}>{page.name}</Text><Text style={styles.position}>{position}</Text></View>
    <Text style={styles.label}>영업이익</Text>
    {loading ? <View style={styles.skeletons}><Skeleton width={150} height={26} /><Skeleton width={120} height={13} /></View> : <>
      {!page.cell.hasRevenue ? <Text style={styles.unknown}>기록 없음</Text>
        : profit == null ? <Text style={styles.unknown}>확인 필요</Text>
        : <NumericText style={[styles.big, profit < 0 && styles.negative]}>{wonText(profit)}</NumericText>}
      {page.comparison && <SentenceText sentence={page.comparison} style={styles.compare} />}
    </>}
    <Bars bars={page.bars} loading={loading} onBar={onBar} />
    {!loading && page.sentences.length > 0 && <View style={styles.say}>{page.sentences.map((sentence, i) => <SentenceText key={i} sentence={sentence} style={styles.sayText} />)}</View>}
  </View>;
}

const BAR_TRACK = 96;

function Bars({ bars, loading, onBar }: { bars: CarouselPage['bars']; loading: boolean; onBar: (item: SeriesItem) => void }) {
  const values = bars.map(bar => bar.cell.hasRevenue ? bar.cell.profit : null);
  const max = Math.max(1, ...values.filter((value): value is number => value != null).map(Math.abs));
  return <View style={styles.bars}>
    {bars.map((bar, i) => {
      const value = values[i], on = i === bars.length - 1;
      const text = !bar.cell.hasRevenue ? '기록 없음' : value == null ? '확인 필요' : `${manShort(value)}원`;
      return <Pressable key={bar.item.key} accessibilityRole="button" accessibilityLabel={`${bar.item.name} ${text}`} accessibilityState={{ selected: on }}
        onPress={() => onBar(bar.item)} style={styles.bar}>
        <NumericText style={styles.barValue} numberOfLines={1}>{on && !loading && value != null ? manShort(value) : ''}</NumericText>
        <View style={styles.barTrack}>
          {loading ? <Skeleton width={24} height={40 + (i % 3) * 14} radius={6} />
            : value == null ? <View style={styles.barNone} />
            : <View style={[styles.barFill, { height: Math.max(4, Math.abs(value) / max * (BAR_TRACK - 4)) }, value < 0 ? styles.barNegative : on && styles.barOn]} />}
        </View>
        <Text style={[styles.barLabel, on && styles.barLabelOn]} numberOfLines={1}>{bar.item.label}</Text>
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  card: { ...CardStyle, padding: 20, paddingBottom: 16 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 24 },
  name: { flex: 1, minWidth: 0, fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.gray600 },
  position: { fontFamily: Fonts.wantedRegular, fontSize: 12.5, color: Colors.gray400 },
  label: { marginTop: 6, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  skeletons: { gap: 6, marginTop: 4 },
  big: { marginTop: 2, fontSize: 22, fontWeight: '600', letterSpacing: -0.4, color: Colors.black },
  negative: { color: Colors.negative },
  unknown: { marginTop: 2, fontFamily: Fonts.wantedSemiBold, fontSize: 18, color: Colors.gray500 },
  compare: { marginTop: 3, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 12, marginHorizontal: -4 },
  bar: { flex: 1, minWidth: 0, minHeight: 44, alignItems: 'stretch', gap: 4 },
  barValue: { height: 15, fontSize: Type.xs, fontWeight: '600', textAlign: 'center', color: Colors.gray700 },
  barTrack: { height: BAR_TRACK, alignItems: 'center', justifyContent: 'flex-end' },
  barFill: { width: '70%', maxWidth: 30, borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: Colors.gray200 },
  barOn: { backgroundColor: Colors.action },
  barNegative: { backgroundColor: Colors.gray300 },
  barNone: { width: '70%', maxWidth: 30, height: 18, borderRadius: 4, borderWidth: 1.5, borderStyle: 'dashed', borderColor: Colors.gray200 },
  barLabel: { fontFamily: Fonts.wantedRegular, fontSize: 11.5, color: Colors.gray500, textAlign: 'center' },
  barLabelOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  say: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.hairline, gap: 2 },
  sayText: { fontFamily: Fonts.wantedRegular, fontSize: 13.5, lineHeight: 21, color: Colors.gray600 },
  dots: { flexDirection: 'row', justifyContent: 'center', marginTop: 4 },
  dotButton: { width: 22, height: 28, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.gray300 },
  dotOn: { width: 16, backgroundColor: Colors.gray600 },
});
