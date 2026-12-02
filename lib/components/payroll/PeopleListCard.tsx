/* design-system: DESIGN.md 인건비(S05) — 목록 바로 위 글자 탭 '전체 | 직원 | 파트타이머'(목록만 거름) + 사람 줄(이름·형태·금액·상태). */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { hasProbationInMonth } from '../../payroll';
import { deductionMode } from '../../payroll/incomeType';
import { PAYROLL_STATUS_LABEL, type LaborRow } from '../../payroll/adminLabor';
import { durationText } from '../../work/payEstimate';
import { ErrorMessage } from '../ErrorMessage';
import { Skeleton, SkeletonGroup } from '../skeleton';
import { Avatar, Chip, StatusChip, payrollText } from './payrollUi';

export type PeopleFilter = 'all' | 'regular' | 'part';
const FILTERS: readonly { key: PeopleFilter; label: string }[] = [
  { key: 'all', label: '전체' }, { key: 'regular', label: '직원' }, { key: 'part', label: '파트타이머' },
];
const HEAD: Record<PeopleFilter, string> = { all: '전체', regular: '직원', part: '파트타이머' };

interface Props {
  rows: LaborRow[];
  filter: PeopleFilter;
  onFilter: (filter: PeopleFilter) => void;
  yearMonth: string;
  isCurrentMonth: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpen: (row: LaborRow) => void;
}

export function filterRows(rows: readonly LaborRow[], filter: PeopleFilter): LaborRow[] {
  if (filter === 'all') return [...rows];
  return rows.filter(row => (filter === 'part') === row.isPart);
}

function conditionText(row: LaborRow): string {
  const { employee, payroll } = row;
  if (!row.isPart) return `월급 ${Number(employee.base_salary).toLocaleString('ko-KR')}원`;
  const wage = employee.hourly_wage != null ? `시급 ${Number(employee.hourly_wage).toLocaleString('ko-KR')}원` : '시급 미등록';
  return payroll?.worked_minutes != null ? `${wage} · ${durationText(Number(payroll.worked_minutes))}` : wage;
}

function PersonRow({ row, filter, yearMonth, onOpen, first }: { row: LaborRow; filter: PeopleFilter; yearMonth: string; onOpen: () => void; first: boolean }) {
  const { employee } = row;
  const amount = row.accrued == null ? (row.isPart ? '—' : '확인 필요') : `${Math.round(row.accrued).toLocaleString('ko-KR')}원`;
  const probation = hasProbationInMonth(employee, yearMonth);
  const freelancer = deductionMode(employee) === 'freelancer';
  return <Pressable accessibilityRole="button" accessibilityLabel={`${employee.name}, ${row.isPart ? '파트타이머' : '정규직'}, ${amount}, ${PAYROLL_STATUS_LABEL[row.status]}`}
    onPress={onOpen} style={({ pressed }) => [s.row, !first && s.rowBorder, pressed && s.pressed]}>
    <Avatar name={employee.name} />
    <View style={s.rowText}>
      <View style={s.nameLine}>
        <Text style={s.name} numberOfLines={1}>{employee.name}</Text>
        {filter === 'all' && <Chip label={row.isPart ? '파트타이머' : '정규직'} tone={row.isPart ? 'gray' : 'blue'} />}
        {probation && <Chip label="수습 90%" />}
        {freelancer && <Chip label="3.3%" />}
      </View>
      <Text style={s.cond} numberOfLines={2}>{conditionText(row)}</Text>
    </View>
    <View style={s.right}>
      <Text style={[s.amount, payrollText.num]}>{amount}</Text>
      <StatusChip status={row.status} />
    </View>
    <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
  </Pressable>;
}

export function PeopleListCard({ rows, filter, onFilter, yearMonth, isCurrentMonth, loading, error, onRetry, onOpen }: Props) {
  const list = filterRows(rows, filter);
  const month = Number(yearMonth.slice(5, 7));
  return <View>
    <View style={s.tabs} accessibilityRole="tablist" accessibilityLabel="직원 목록 거르기">
      {FILTERS.map(item => <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: filter === item.key }}
        onPress={() => onFilter(item.key)} style={s.tab} hitSlop={4}>
        <Text style={[s.tabText, filter === item.key && s.tabTextOn]}>{item.label}</Text>
      </Pressable>)}
    </View>
    <View style={s.card}>
      {loading ? <SkeletonGroup label="직원 목록 불러오는 중" style={s.skeleton}>
        {[0, 1, 2].map(i => <View key={i} style={s.skeletonRow}>
          <Skeleton width={40} height={40} radius={20} />
          <View style={s.skeletonText}><Skeleton width="40%" height={16} /><Skeleton width="60%" height={12} radius={6} /></View>
          <Skeleton width={72} height={16} />
        </View>)}
      </SkeletonGroup> : error ? <View style={s.errorWrap}><ErrorMessage message={error} onRetry={onRetry} /></View> : <>
        <View style={s.head}>
          <Text style={s.headTitle}>{HEAD[filter]} {list.length}명</Text>
          <Text style={s.headSub}>{month}월 {isCurrentMonth ? '오늘까지' : '한 달'} · 세전</Text>
        </View>
        {list.length === 0
          ? <Text style={s.empty}>{filter === 'part' ? '파트타이머가' : '직원이'} 아직 없어요</Text>
          : list.map((row, index) => <PersonRow key={row.employee.id} row={row} filter={filter} yearMonth={yearMonth} first={index === 0} onOpen={() => onOpen(row)} />)}
      </>}
    </View>
  </View>;
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 4, paddingHorizontal: 4, marginBottom: 2 },
  tab: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center' },
  tabText: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.gray400 },
  tabTextOn: { fontFamily: Fonts.wantedSemiBold, color: Colors.black },
  card: { backgroundColor: Colors.white, borderRadius: 20, paddingVertical: 6 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, paddingBottom: 4, paddingHorizontal: 20, gap: 8 },
  headTitle: { fontFamily: Fonts.wantedBold, fontSize: 17, color: Colors.black },
  headSub: { fontFamily: Fonts.wantedMedium, fontSize: 13, color: Colors.gray500 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 10, paddingHorizontal: 20 },
  rowBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  pressed: { backgroundColor: Colors.gray50 },
  rowText: { flex: 1, minWidth: 0 },
  nameLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  name: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black, flexShrink: 1 },
  cond: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 18, color: Colors.gray500, marginTop: 2 },
  right: { alignItems: 'flex-end', gap: 4 },
  amount: { fontSize: 16, color: Colors.black },
  empty: { paddingTop: 8, paddingBottom: 18, paddingHorizontal: 20, fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500 },
  skeleton: { paddingHorizontal: 20, paddingVertical: 10, gap: 16 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  skeletonText: { flex: 1, gap: 6 },
  errorWrap: { padding: 16 },
});
