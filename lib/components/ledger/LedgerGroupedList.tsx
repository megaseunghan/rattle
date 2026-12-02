/**
 * 날짜별로 묶은 목록(S06 v2 목록 탭, 뱅크샐러드식): 날짜 줄 왼쪽 '11월 28일 금요일', 오른쪽 그날 합계, 아래 줄들.
 * 최근 며칠만 보이고 나머지는 '지난 n일 · n건 더 보기'로 편다. 목록에 휴지통은 없다(삭제는 상세에서).
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { CardStyle } from '../../../constants/designTokens';
import { Fonts } from '../../../constants/fonts';
import { formatWon } from '../../calendar/monthGrid';
import { WEEKDAY_LETTERS, weekdayOf } from '../../work/dates';
import { AppIcon } from '../../icons/AppIcon';
import { NumericText } from '../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { LedgerRow, type LedgerRowItem } from './LedgerRow';

export interface LedgerDayGroup {
  date: string;
  total: number;
  rows: readonly LedgerRowItem[];
}

export interface LedgerGroupedListProps {
  groups: readonly LedgerDayGroup[];
  today: string;
  loading: boolean;
  /** 처음 보일 날 수 */
  initialDays?: number;
}

const DEFAULT_DAYS = 5;
const SKELETON_ROWS = 4;

function dayHeader(date: string): string {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 ${WEEKDAY_LETTERS[weekdayOf(date)]}요일`;
}

export function LedgerGroupedList({ groups, today, loading, initialDays = DEFAULT_DAYS }: LedgerGroupedListProps) {
  const [expanded, setExpanded] = useState(false);
  if (loading) {
    return <View style={s.card}>
      <SkeletonGroup label="목록 불러오는 중">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => <View key={index} style={s.skRow}>
          <Skeleton width={36} height={36} radius={18} />
          <View style={s.skText}><Skeleton width="45%" height={15} /><Skeleton width="30%" height={12} style={s.skSub} /></View>
          <Skeleton width={72} height={16} />
        </View>)}
      </SkeletonGroup>
    </View>;
  }
  const shown = expanded ? groups : groups.slice(0, initialDays);
  const hidden = groups.slice(shown.length);
  const hiddenRows = hidden.reduce((sum, group) => sum + group.rows.length, 0);
  return <View style={s.card} testID="ledger-grouped-list">
    {shown.map((group, index) => <View key={group.date} style={[s.group, index > 0 && s.groupGap]}>
      <View style={s.head} accessible accessibilityRole="header" accessibilityLabel={`${dayHeader(group.date)}${group.date === today ? ' 오늘' : ''}, 합계 ${formatWon(group.total)}`}>
        <Text style={s.day}>{dayHeader(group.date)}</Text>
        {group.date === today && <View style={s.todayChip}><Text style={s.todayText}>오늘</Text></View>}
        <View style={s.grow} />
        <NumericText style={s.total}>{formatWon(group.total)}</NumericText>
      </View>
      {group.rows.map(row => <LedgerRow key={row.key} item={row} />)}
    </View>)}
    {hidden.length > 0 && <Pressable onPress={() => setExpanded(true)} accessibilityRole="button" style={s.more}>
      <Text style={s.moreText}>지난 {hidden.length}일 · {hiddenRows}건 더 보기</Text>
      <AppIcon name="chevron-down" size={16} color={Colors.gray600} />
    </Pressable>}
  </View>;
}

const s = StyleSheet.create({
  card: { ...CardStyle, paddingHorizontal: 20, paddingVertical: 12 },
  group: {},
  groupGap: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.hairline },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 },
  day: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500 },
  todayChip: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: Colors.bg },
  todayText: { fontFamily: Fonts.wantedSemiBold, fontSize: 11, color: Colors.action },
  grow: { flex: 1 },
  total: { fontSize: 13, fontWeight: '500', color: Colors.gray600 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 44, marginTop: 4 },
  moreText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  skRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
  skText: { flex: 1 },
  skSub: { marginTop: 6 },
});
