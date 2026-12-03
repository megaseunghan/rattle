/** S10·S11 청소 화면 공통 부품: 권한 판정·글자 탭·분류 이름(확정 시안 2026-12-03). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { useAuth } from '../../contexts/AuthContext';
import type { CleaningSegment } from '../../../types';

export const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const;
export const SEGMENT_TITLES: Record<CleaningSegment, string> = { open: '오픈 준비', close: '마감 정리', weekday: '요일별 할 일' };

/**
 * 체크리스트 항목 편집: 사장·점장·정규직만(권한 표 ④ — 파트타이머는 체크만). 서버(cleaning_items RLS)와 같은 기준이다.
 * 역할을 아직 모르면 열지 않는다.
 */
export function useCanEditChecklist(): boolean {
  const { user, store, permissionsReady, canManageStore, storeRole } = useAuth();
  return !!user && !!store && permissionsReady && (canManageStore || storeRole === 'employee');
}

export interface TextTab<K extends string> { key: K; label: string }

export function TextTabs<K extends string>({ tabs, value, onChange, disabled }: {
  tabs: readonly TextTab<K>[]; value: K; onChange: (key: K) => void; disabled?: boolean;
}) {
  return <View style={styles.tabs} accessibilityRole="tablist">
    {tabs.map(tab => {
      const selected = tab.key === value;
      return <Pressable key={tab.key} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected, disabled: !!disabled }}
        disabled={disabled} onPress={() => onChange(tab.key)} style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
        <Text style={[styles.tabText, selected && styles.tabTextSelected]}>{tab.label}</Text>
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 2, paddingHorizontal: 4 },
  tab: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, justifyContent: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: 16, color: Colors.gray500 },
  tabTextSelected: { fontFamily: Fonts.wantedBold, color: Colors.black },
  pressed: { opacity: 0.6 },
});
