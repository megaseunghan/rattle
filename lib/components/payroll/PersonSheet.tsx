/* design-system: DESIGN.md 인건비(S05) — 사람을 누르면 여는 아래 시트(A안 메뉴 줄). 긴 입력은 시트를 닫고 새 화면으로 연다. 맨 아래 급여 지우기 버튼. */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import type { WageHistory } from '../../../types';
import { AppIcon } from '../../icons/AppIcon';
import { hasProbationInMonth } from '../../payroll';
import { deductionMode } from '../../payroll/incomeType';
import { PAYROLL_STATUS_LABEL, type LaborRow } from '../../payroll/adminLabor';
import { durationText } from '../../work/payEstimate';
import { TitledSheet } from '../ui/TitledSheet';
import { Avatar, InfoNote, MenuRow, payrollText } from './payrollUi';

export type PersonAction = 'slip' | 'work' | 'wage' | 'info';

interface Props {
  row: LaborRow | null;
  visible: boolean;
  yearMonth: string;
  isCurrentMonth: boolean;
  /** 근무·급여를 바꿀 수 있는지(점장 본인은 false) */
  canChange: boolean;
  history: { rows: WageHistory[]; loading: boolean; error: boolean };
  onAction: (action: PersonAction) => void;
  onDelete: () => void;
  onClose: () => void;
  onDismiss?: () => void;
}

const won = (value: number) => `${Math.round(value).toLocaleString('ko-KR')}원`;

function condition(row: LaborRow): string {
  return row.isPart
    ? (row.employee.hourly_wage != null ? `시급 ${won(Number(row.employee.hourly_wage))}` : '시급 미등록')
    : `월급 ${won(Number(row.employee.base_salary))}`;
}

function HistoryList({ row, history }: { row: LaborRow; history: Props['history'] }) {
  if (history.loading) return <Text style={s.histEmpty}>불러오는 중이에요</Text>;
  if (history.error) return <Text style={s.histEmpty}>이력을 불러오지 못했어요. 목록을 당겨서 다시 불러와 주세요.</Text>;
  if (!history.rows.length) return <Text style={s.histEmpty}>이력이 없어요</Text>;
  return <View>
    <Text style={s.histHint}>적용일 기준이에요. 지난 손익은 그때 급여로 계산해요.</Text>
    {history.rows.map((item, index) => {
      const amount = row.isPart
        ? (item.hourly_wage == null ? '시급 확인 필요' : `시급 ${won(Number(item.hourly_wage))}`)
        : `월급 ${won(Number(item.base_salary))}`;
      return <View key={item.id} style={[s.histRow, index > 0 && s.histBorder]}>
        <Text style={[s.histDate, payrollText.num]}>{item.effective_date}</Text>
        <View style={s.histBody}>
          <Text style={s.histAmount}>{amount}</Text>
          {!!item.memo && <Text style={s.histMemo}>{item.memo}</Text>}
        </View>
      </View>;
    })}
  </View>;
}

export function PersonSheet({ row, visible, yearMonth, isCurrentMonth, canChange, history, onAction, onDelete, onClose, onDismiss }: Props) {
  const [mode, setMode] = useState<'menu' | 'history'>('menu');
  useEffect(() => { if (visible) setMode('menu'); }, [visible, row?.employee.id]);
  if (!row) return <TitledSheet visible={false} title="" onClose={onClose} onDismiss={onDismiss}><View /></TitledSheet>;
  const { employee, payroll } = row;
  const month = Number(yearMonth.slice(5, 7));
  const tags = [row.isPart ? '파트타이머' : '정규직', condition(row),
    ...(hasProbationInMonth(employee, yearMonth) ? ['수습 90%'] : []), ...(deductionMode(employee) === 'freelancer' ? ['3.3%'] : [])];
  const amountLabel = `${month}월 ${isCurrentMonth ? '오늘까지' : '한 달'}${row.isPart && payroll?.worked_minutes != null ? ` · ${durationText(Number(payroll.worked_minutes))}` : ''}`;
  const slipDetail = payroll ? `${PAYROLL_STATUS_LABEL[row.status]} · 예상 실수령 ${won(Number(payroll.net_pay))}` : '아직 만들지 않았어요';
  const title = mode === 'history' ? `${employee.name} · 급여 조건 이력` : employee.name;
  return <TitledSheet visible={visible} title={title} onClose={onClose} onDismiss={onDismiss}>
    {mode === 'history' ? <View style={s.body}>
      <Pressable accessibilityRole="button" accessibilityLabel="메뉴로 돌아가기" onPress={() => setMode('menu')} style={s.back}>
        <AppIcon name="chevron-back" size={18} color={Colors.gray600} /><Text style={s.backText}>메뉴로</Text>
      </Pressable>
      <HistoryList row={row} history={history} />
    </View> : <View style={s.body}>
      <View style={s.who}>
        <Avatar name={employee.name} size={48} />
        <Text style={s.whoSub}>{tags.join(' · ')}</Text>
      </View>
      <View style={s.sum}>
        <Text style={s.sumKey}>{amountLabel}</Text>
        <Text style={[s.sumValue, payrollText.numBold]}>{row.accrued == null ? (row.isPart ? '—' : '확인 필요') : won(row.accrued)}</Text>
      </View>
      {!canChange && <View style={s.noteWrap}><InfoNote>본인 급여와 근무시간은 사장님이 작성하고 바꿔요.</InfoNote></View>}
      <View style={s.menu}>
        <MenuRow icon="cash-outline" title={`${month}월 급여 명세`} detail={slipDetail} onPress={() => onAction('slip')} />
        {row.isPart && canChange && <MenuRow icon="time-outline" title="근무시간"
          detail={payroll?.worked_minutes != null ? `${durationText(Number(payroll.worked_minutes))} · 날짜별로 고치기` : '아직 입력하지 않았어요'} onPress={() => onAction('work')} />}
        {canChange && <MenuRow icon="calendar-outline" title="급여 조건 바꾸기" detail={`${condition(row)} · 적용일과 함께`} onPress={() => onAction('wage')} />}
        <MenuRow icon="time-outline" title="급여 조건 이력" accessibilityLabel="급여 조건 이력"
          detail={history.loading ? '불러오는 중' : history.error ? '불러오지 못했어요' : `${history.rows.length}건`} onPress={() => setMode('history')} />
        <MenuRow icon="person-outline" title="직원 정보" detail="입사일·세금·수습·계좌" onPress={() => onAction('info')} last />
      </View>
      {payroll && canChange && <Pressable accessibilityRole="button" onPress={onDelete} style={({ pressed }) => [s.delete, pressed && s.pressed]}>
        <Text style={s.deleteText}>{month}월 급여 지우기</Text>
      </Pressable>}
    </View>}
  </TitledSheet>;
}

const s = StyleSheet.create({
  body: { paddingBottom: 8 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  whoSub: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500 },
  sum: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, backgroundColor: Colors.gray50, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, marginTop: 16 },
  sumKey: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray600 },
  sumValue: { fontSize: 20, color: Colors.black },
  noteWrap: { marginTop: 12 },
  menu: { marginTop: 8 },
  delete: { minHeight: 48, borderRadius: 12, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  deleteText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.negative },
  pressed: { opacity: 0.7 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, alignSelf: 'flex-start' },
  backText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray600 },
  histHint: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500, marginBottom: 4 },
  histRow: { flexDirection: 'row', gap: 12, paddingVertical: 12 },
  histBorder: { borderTopWidth: 1, borderTopColor: Colors.hairline },
  histDate: { width: 92, fontSize: 14, color: Colors.gray500 },
  histBody: { flex: 1 },
  histAmount: { fontFamily: Fonts.wantedSemiBold, fontSize: 14, color: Colors.black },
  histMemo: { fontFamily: Fonts.wantedRegular, fontSize: 13, color: Colors.gray500 },
  histEmpty: { fontFamily: Fonts.wantedRegular, fontSize: 14, color: Colors.gray500, textAlign: 'center', paddingVertical: 28 },
});
