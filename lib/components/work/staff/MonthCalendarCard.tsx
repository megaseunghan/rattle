/**
 * 직원 '내 근무' 월 달력(시안 WORK A안). 칸마다 출근·퇴근 두 줄, 빠짐, 근무 중(초록), 확인 대기 파란 점,
 * 남은 근무일은 점선 칸 + 근무표 시각, 근무표에 있는데 기록이 없는 지난날은 '기록 없음'. 요일 글자는 검정.
 * 대타로 쉬는 날은 회색 '대타로 쉼'(빠짐 아님), 대타로 맡은 날은 시각 아래 '대타'(결원·대타 시안 E4).
 * 내 근무가 있는 날 따로 대타를 맡으면 내 근무 시각 아래 '+대타'. 대타·쉰 날 표시를 못 받으면 달력은 그대로 두고
 * 한 줄로 알리며, 기록 없는 지난 근무는 '확인 중'으로 둔다.
 */
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { CHECKING_TEXT, MonthCell, NO_RECORD_TEXT } from '../../../work/monthCalendar';
import { COVER_EXTRA_TEXT, COVER_TEXT, plannedText } from '../../../work/schedule';
import { NumericText } from '../../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../../skeleton';

const LETTERS = ['월', '화', '수', '목', '금', '토', '일'];

export interface MonthCalendarCardProps {
  month: string;
  grid: (MonthCell | null)[][];
  loading: boolean;
  error: boolean;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onRetry: () => void;
  onSelect: (cell: MonthCell) => void;
  /** 대타·쉰 날 표시를 못 받았다(달력은 그대로 그린다) */
  exceptionsError?: boolean;
  onRetryExceptions?: () => void;
}

/** 대타 표시 글자: 내 근무에 더한 대타면 '+대타', 대타 근무만 있는 날이면 '대타' */
function coverMark(cell: MonthCell): string | null {
  if (cell.cover?.side !== 'in') return null;
  return cell.coverShift ? COVER_EXTRA_TEXT : COVER_TEXT;
}

const CalendarCell = memo(function CalendarCell({ cell, onSelect }: { cell: MonthCell; onSelect: (cell: MonthCell) => void }) {
  const dashed = cell.kind === 'planned';
  const mark = coverMark(cell);
  const label = cellLabel(cell);
  return <Pressable onPress={() => onSelect(cell)} accessibilityRole="button" accessibilityLabel={label}
    style={({ pressed }) => [s.cell, dashed && s.dashed, pressed && s.pressed]}>
    <View style={[s.dayWrap, cell.isToday && s.todayWrap]}>
      <NumericText style={[s.day, cell.isToday && s.todayText]}>{cell.day}</NumericText>
      {cell.pending && <View style={s.dot} />}
    </View>
    {cell.kind === 'record' && <>
      <NumericText style={[s.time, cell.inText === '빠짐' && s.missing]} numberOfLines={1} adjustsFontSizeToFit>{cell.inText}</NumericText>
      <NumericText style={[s.time, cell.working && s.working, cell.outText === '빠짐' && s.missing]} numberOfLines={1} adjustsFontSizeToFit>{cell.outText}</NumericText>
      {cell.overnight && <Text style={s.overnight}>익일</Text>}
      {!!cell.coverShift && <Text style={s.cover}>{COVER_EXTRA_TEXT}</Text>}
    </>}
    {cell.kind === 'planned' && cell.planned && <>
      <NumericText style={[s.time, s.plannedTime]} numberOfLines={1} adjustsFontSizeToFit>{cell.planned.start}</NumericText>
      <NumericText style={[s.time, s.plannedTime]} numberOfLines={1} adjustsFontSizeToFit>{cell.planned.end}</NumericText>
      {cell.planned.overnight && <Text style={s.overnight}>익일</Text>}
      {!!mark && <Text style={s.cover}>{mark}</Text>}
    </>}
    {cell.kind === 'pastPlanned' && cell.planned && <>
      <NumericText style={[s.time, s.pastTime]} numberOfLines={1} adjustsFontSizeToFit>{cell.planned.start}</NumericText>
      <NumericText style={[s.time, s.pastTime]} numberOfLines={1} adjustsFontSizeToFit>{cell.planned.end}</NumericText>
      {cell.planned.overnight && <Text style={s.overnight}>익일</Text>}
      {!!mark && <Text style={s.cover}>{mark}</Text>}
    </>}
    {cell.kind === 'noRecord' && <Text style={s.noRecord} numberOfLines={2}>{NO_RECORD_TEXT}</Text>}
    {cell.kind === 'dayOff' && <Text style={s.noRecord} numberOfLines={2}>{cell.offText}</Text>}
    {cell.kind === 'checking' && <Text style={s.noRecord} numberOfLines={2}>{CHECKING_TEXT}</Text>}
  </Pressable>;
});

function cellLabel(cell: MonthCell): string {
  const day = `${Number(cell.date.slice(5, 7))}월 ${cell.day}일${cell.isToday ? ' 오늘' : ''}`;
  const pending = `${cell.coverShift ? `, 대타 근무 ${plannedText(cell.coverShift)} 더함` : ''}${cell.pending ? ', 확인 대기 중인 요청 있음' : ''}`;
  if (cell.kind === 'record') return `${day} 출근 ${cell.inText}, 퇴근 ${cell.overnight ? '익일 ' : ''}${cell.outText}${pending}`;
  if (cell.kind === 'planned' && cell.planned) return `${day} ${cell.cover?.side === 'in' && !cell.coverShift ? '대타 ' : ''}근무 예정 ${cell.planned.start}부터 ${cell.planned.overnight ? '익일 ' : ''}${cell.planned.end}까지${pending}`;
  if (cell.kind === 'pastPlanned' && cell.planned) return `${day} 근무표 ${cell.planned.start}부터 ${cell.planned.overnight ? '익일 ' : ''}${cell.planned.end}까지${pending}`;
  if (cell.kind === 'noRecord') return `${day} ${NO_RECORD_TEXT}${pending}`;
  if (cell.kind === 'dayOff') return `${day} ${cell.offText ?? ''}${pending}`;
  if (cell.kind === 'checking') return `${day} ${CHECKING_TEXT}${pending}`;
  return `${day}${pending}`;
}

export function MonthCalendarCard(props: MonthCalendarCardProps) {
  const { month, grid, loading, error } = props;
  const monthNumber = Number(month.slice(5));
  return <View style={s.card} testID="my-work-calendar">
    <View style={s.header}>
      <Text style={s.title} accessibilityRole="header">내 근무 달력</Text>
      <View style={s.nav}>
        <Pressable onPress={props.onPrev} disabled={!props.canPrev} accessibilityRole="button" accessibilityLabel="지난달" style={s.navButton}>
          <AppIcon name="chevron-back" size={20} color={props.canPrev ? Colors.black : Colors.gray300} />
        </Pressable>
        <NumericText style={s.month}>{monthNumber}월</NumericText>
        <Pressable onPress={props.onNext} disabled={!props.canNext} accessibilityRole="button" accessibilityLabel="다음 달" style={s.navButton}>
          <AppIcon name="chevron-forward" size={20} color={props.canNext ? Colors.black : Colors.gray300} />
        </Pressable>
      </View>
    </View>
    {props.exceptionsError && !error && <View style={s.notice}>
      <Text style={s.noticeText}>대타·쉰 날 표시를 불러오지 못했어요</Text>
      <Pressable accessibilityRole="button" onPress={props.onRetryExceptions} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
    </View>}
    <View style={s.week}>{LETTERS.map(letter => <Text key={letter} style={s.letter}>{letter}</Text>)}</View>
    {error ? <View style={s.failure}>
      <Text style={s.muted}>근무 기록을 불러오지 못했어요</Text>
      <Pressable accessibilityRole="button" onPress={props.onRetry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
    </View> : loading ? <SkeletonGroup label="근무 기록 불러오는 중" style={s.skeleton}>
      {[0, 1, 2, 3, 4].map(row => <View key={row} style={s.week}>{LETTERS.map(letter => <View key={letter} style={s.cell}><Skeleton width={18} height={14} /><Skeleton width={30} height={10} radius={4} /></View>)}</View>)}
    </SkeletonGroup> : grid.map((week, index) => <View key={index} style={s.week}>
      {week.map((cell, column) => cell ? <CalendarCell key={cell.date} cell={cell} onSelect={props.onSelect} /> : <View key={`blank-${column}`} style={s.cell} />)}
    </View>)}
  </View>;
}

const s = StyleSheet.create({
  pastTime: { color: Colors.gray400 },
  card: { ...CardStyle, paddingHorizontal: 12, paddingTop: 18, paddingBottom: 14 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, marginBottom: 10 },
  title: { fontFamily: Fonts.wantedBold, fontSize: Type.lg, color: Colors.black },
  nav: { flexDirection: 'row', alignItems: 'center' },
  navButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  month: { fontSize: Type.lg, fontWeight: '700', color: Colors.black, minWidth: 40, textAlign: 'center' },
  week: { flexDirection: 'row' },
  letter: { flex: 1, textAlign: 'center', fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.black, paddingVertical: 6 },
  cell: { flex: 1, minHeight: 64, alignItems: 'center', paddingTop: 4, paddingBottom: 4, marginHorizontal: 1, marginVertical: 2, borderRadius: 10, borderWidth: 1.5, borderColor: 'transparent', gap: 1 },
  dashed: { borderColor: Colors.gray300, borderStyle: 'dashed' },
  pressed: { backgroundColor: Colors.gray50 },
  dayWrap: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  todayWrap: { backgroundColor: Colors.black },
  day: { fontSize: Type.md, fontWeight: '600', color: Colors.black },
  todayText: { color: Colors.white },
  dot: { position: 'absolute', top: -1, right: -5, width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.action },
  time: { fontSize: 11, lineHeight: 14, color: Colors.gray700, maxWidth: '100%' },
  plannedTime: { color: Colors.gray500 },
  working: { color: Colors.positive, fontWeight: '600' },
  missing: { color: Colors.gray400 },
  overnight: { fontFamily: Fonts.wantedMedium, fontSize: 9, lineHeight: 11, color: Colors.gray500 },
  cover: { fontFamily: Fonts.wantedSemiBold, fontSize: 9, lineHeight: 11, color: Colors.action },
  noRecord: { fontFamily: Fonts.wantedRegular, fontSize: 10, lineHeight: 13, color: Colors.gray400, textAlign: 'center' },
  failure: { alignItems: 'center', paddingVertical: 28, gap: 2 },
  notice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', paddingLeft: 8, marginBottom: 4 },
  noticeText: { flexShrink: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  muted: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  link: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.action },
  skeleton: { gap: 2 },
});
