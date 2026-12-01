/**
 * 달력 먼저 화면 맨 위 줄(S25 B안): 왼쪽 작은 ‹ 11월 ›, 오른쪽 글자 탭 '달력 | 목록'. 매입·비용(S06)도 같은 줄을 쓴다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';

export interface LedgerTab<T extends string> {
  key: T;
  label: string;
}

export interface LedgerMonthBarProps<T extends string> {
  monthLabel: string;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  tabs: readonly LedgerTab<T>[];
  activeTab: T;
  onTab: (key: T) => void;
}

export function LedgerMonthBar<T extends string>({ monthLabel, canNext, onPrev, onNext, tabs, activeTab, onTab }: LedgerMonthBarProps<T>) {
  return <View style={s.row}>
    <View style={s.arrows}>
      <Pressable onPress={onPrev} accessibilityRole="button" accessibilityLabel="이전 달" style={s.arrow} hitSlop={4}>
        <AppIcon name="chevron-back" size={20} color={Colors.gray600} />
      </Pressable>
      <NumericText style={s.month} accessibilityRole="header">{monthLabel}</NumericText>
      <Pressable onPress={onNext} disabled={!canNext} accessibilityRole="button" accessibilityLabel="다음 달"
        accessibilityState={{ disabled: !canNext }} style={s.arrow} hitSlop={4}>
        <AppIcon name="chevron-forward" size={20} color={canNext ? Colors.gray600 : Colors.gray300} />
      </Pressable>
    </View>
    <View style={s.tabs} accessibilityRole="tablist">
      {tabs.map(tab => {
        const selected = tab.key === activeTab;
        return <Pressable key={tab.key} onPress={() => onTab(tab.key)} accessibilityRole="tab" accessibilityState={{ selected }} style={s.tab}>
          <Text style={[s.tabText, selected && s.tabSelected]}>{tab.label}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, gap: 8 },
  arrows: { flexDirection: 'row', alignItems: 'center' },
  arrow: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  month: { fontSize: 17, fontWeight: '700', color: Colors.black, minWidth: 48, textAlign: 'center' },
  tabs: { flexDirection: 'row', gap: 4 },
  tab: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray400 },
  tabSelected: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
});
