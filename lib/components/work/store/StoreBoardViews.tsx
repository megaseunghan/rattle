/**
 * 사장·점장 매장 근무 보기(시안 WORK E안 → 2026-12-04 홈으로 옮김).
 * 한 주 기록(홈 근무표 '한 주 기록 보기' 시트): 사람 × 요일(월~일), 칸 숫자는 시간 소수 한 자리, 이름 아래 주 합계는 정확히.
 * 5명 + 흐린 6번째 줄 + 'n명 더 보기', 오늘 근무자 먼저. 근무표에는 이름·시간·출근 여부만(금액 없음).
 * 사람·그날 하루 기록: 홈 근무표 줄을 누르면 시트로, 한 주 기록 칸을 누르면 같은 시트 안 다음 단계로 연다.
 * 대타(결원·대타 시안 M1): 대타로 쉰 칸은 회색 '대타로 쉼'(빠짐 아님), 대타 근무 칸은 시간 아래 '대타'. 하루 기록에 '○○ 님 대신'.
 * 급여 마감 때 답한 쉰 날은 '빠짐' 대신 그 종류를 보인다. 여기에는 금액을 넣지 않는다.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../WorkSheet';
import { kstDateOf, kstTime, shortDateText, weekdayOf, WEEKDAY_LETTERS } from '../../../work/dates';
import { ABSENCE_TEXT, COVER_EXTRA_TEXT, COVER_OFF_TEXT, COVER_TEXT, plannedText, type AbsenceKind, type CoverMark, type PlannedShift } from '../../../work/schedule';
import { CHECKING_TEXT } from '../../../work/monthCalendar';
import { BoardCell, BoardRow, durationText, hoursDecimal, type PersonDay } from '../../../work/storeBoard';

export type { PersonDay };

const VISIBLE_ROWS = 5;

// ─── 이번 주 ─────────────────────────────────────────────
/** 빠진 칸 글자: 답한 쉰 날이면 그 종류, 대타·쉰 날 표시를 못 받았으면 '확인 중', 아니면 '빠짐' */
function missedText(cell: BoardCell, uncertain: boolean): string {
  if (cell.state === 'missed' && cell.absence) return ABSENCE_TEXT[cell.absence];
  return cell.state === 'missed' && uncertain ? CHECKING_TEXT : '빠짐';
}

function coverMarkText(cell: BoardCell): string | null {
  if (cell.cover?.side !== 'in' || cell.state === 'coverOff') return null;
  return cell.coverShift ? COVER_EXTRA_TEXT : COVER_TEXT;
}

function cellLabel(row: BoardRow, cell: BoardCell, uncertain: boolean): string {
  const day = `${shortDateText(cell.date)}`;
  const base = { done: '근무함', working: '근무 중', planned: '예정', missed: '빠짐', noOut: '퇴근 기록 없음', past: '지난 근무표', off: '근무 없음', coverOff: COVER_OFF_TEXT }[cell.state];
  const mark = coverMarkText(cell);
  const coverText = cell.coverShift ? `대타 근무 ${plannedText(cell.coverShift)} 더함` : COVER_TEXT;
  const text = cell.state === 'missed' ? missedText(cell, uncertain) : `${mark && !cell.coverShift ? `${COVER_TEXT} ` : ''}${base}${mark && cell.coverShift ? `, ${coverText}` : ''}`;
  return `${row.person.name} ${day} ${text}${cell.minutes != null && cell.state !== 'missed' && cell.state !== 'noOut' && cell.state !== 'off' ? ` ${durationText(cell.minutes)}` : ''}`;
}

function Cell({ row, cell, today, uncertain, onPress }: { row: BoardRow; cell: BoardCell; today: string; uncertain: boolean; onPress: () => void }) {
  const mark = coverMarkText(cell);
  const number = cell.minutes != null ? hoursDecimal(cell.minutes) : '';
  if (cell.state === 'off') return <View style={s.cell}><Text style={s.offDot}>·</Text></View>;
  return <Pressable accessibilityRole="button" accessibilityLabel={cellLabel(row, cell, uncertain)} onPress={onPress}
    style={[s.cell, s.cellBox, cell.state === 'done' && s.cellDone, cell.state === 'working' && s.cellWorking,
      cell.state === 'planned' && s.cellPlanned, cell.state === 'past' && s.cellPast, (cell.state === 'missed' || cell.state === 'noOut' || cell.state === 'coverOff') && s.cellMissed, cell.date === today && cell.state === 'done' && s.cellTodayDone]}>
    {cell.state === 'coverOff' ? <Text style={s.missedText} numberOfLines={2} adjustsFontSizeToFit>{COVER_OFF_TEXT}</Text>
      : cell.state === 'missed' || cell.state === 'noOut' ? <Text style={s.missedText} numberOfLines={2} adjustsFontSizeToFit>{cell.state === 'noOut' ? '빠짐' : missedText(cell, uncertain)}</Text>
      : <NumericText style={[s.cellText, cell.state === 'working' && s.cellTextOn, cell.state === 'planned' && s.cellTextPlan, cell.state === 'past' && s.cellTextPast]} numberOfLines={1} adjustsFontSizeToFit>{number}</NumericText>}
    {!!mark && <Text style={[s.coverMark, cell.state === 'working' && s.cellTextOn]}>{mark}</Text>}
  </Pressable>;
}

export interface WeekBoardProps {
  dates: readonly string[];
  today: string;
  rows: readonly BoardRow[];
  onSelect: (row: BoardRow, cell: BoardCell) => void;
  /** 대타·쉰 날 표시를 못 받았다. 기록 없는 지난 근무를 '빠짐' 대신 '확인 중'으로 둔다 */
  uncertain?: boolean;
}

export function WeekBoard({ dates, today, rows, onSelect, uncertain = false }: WeekBoardProps) {
  const [expanded, setExpanded] = useState(false);
  const hidden = Math.max(0, rows.length - VISIBLE_ROWS);
  const shown = expanded || rows.length <= VISIBLE_ROWS + 1 ? rows : rows.slice(0, VISIBLE_ROWS + 1);
  const fadedIndex = !expanded && rows.length > VISIBLE_ROWS + 1 ? VISIBLE_ROWS : -1;
  return <View>
    <View style={s.boardHead}>
      <View style={s.nameCol} />
      {dates.map(date => <View key={date} style={[s.dayHead, date === today && s.dayHeadToday]}>
        <Text style={[s.dayLetter, date === today && s.dayHeadTextToday]}>{WEEKDAY_LETTERS[weekdayOf(date)]}</Text>
        <NumericText style={[s.dayNumber, date === today && s.dayHeadTextToday]}>{Number(date.slice(8))}</NumericText>
      </View>)}
    </View>
    {!rows.length && <Text style={s.empty}>이번 주 근무표가 없어요</Text>}
    {shown.map((row, index) => <View key={row.person.employeeId} style={[s.boardRow, index === fadedIndex && s.faded]}
      pointerEvents={index === fadedIndex ? 'none' : 'auto'} accessibilityElementsHidden={index === fadedIndex} importantForAccessibility={index === fadedIndex ? 'no-hide-descendants' : 'auto'}>
      <View style={s.nameCol}>
        <Text style={s.boardName} numberOfLines={1}>{row.person.name}</Text>
        <NumericText style={s.total}>{durationText(row.totalMinutes)}</NumericText>
      </View>
      {row.cells.map(cell => <Cell key={cell.date} row={row} cell={cell} today={today} uncertain={uncertain} onPress={() => onSelect(row, cell)} />)}
    </View>)}
    {hidden > 1 && <Pressable accessibilityRole="button" onPress={() => setExpanded(value => !value)} style={s.more}>
      <Text style={s.moreText}>{expanded ? '접기' : `${hidden}명 더 보기`}</Text>
      <AppIcon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray600} />
    </Pressable>}
    <View style={s.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[s.swatch, s.cellDone]} /><Text style={s.legendText}>근무함</Text>
      <View style={[s.swatch, s.cellWorking]} /><Text style={s.legendText}>근무 중</Text>
      <View style={[s.swatch, s.cellPlanned]} /><Text style={s.legendText}>예정</Text>
      <Text style={s.legendText}>숫자는 시간</Text>
    </View>
  </View>;
}

// ─── 사람·그날 하루 기록 ──────────────────────────────────
export function personDayTitle(value: PersonDay): string {
  return `${value.person.name} · ${shortDateText(value.date)}`;
}

export function PersonDayBody({ value, today }: { value: PersonDay; today: string }) {
  const record = value.record;
  const future = value.date > today;
  const out = record?.clockOut && !record.working ? `${kstDateOf(record.clockOut.punched_at) > value.date ? '익일 ' : ''}${kstTime(record.clockOut.punched_at)}` : record?.working ? '근무 중' : '기록 없음';
  return <View>
    <View style={s.sheetRow}>
      <Text style={s.sheetLabel}>근무표</Text>
      <View style={s.flex}>
        <NumericText style={[s.sheetValue, !value.planned && s.sheetMuted]}>{value.planned ? plannedText(value.planned) : '없음'}</NumericText>
        {value.planned?.minutes != null && <NumericText style={s.sub}>{durationText(value.planned.minutes)}</NumericText>}
      </View>
    </View>
    {!future && <>
      <View style={s.sheetRow}><Text style={s.sheetLabel}>출근</Text><NumericText style={[s.sheetValue, !record?.clockIn && s.sheetMuted]}>{record?.clockIn ? kstTime(record.clockIn.punched_at) : '기록 없음'}</NumericText></View>
      <View style={s.sheetRow}><Text style={s.sheetLabel}>퇴근</Text><NumericText style={[s.sheetValue, !record?.clockOut && !record?.working && s.sheetMuted, record?.working && s.workingText]}>{out}</NumericText></View>
      {record?.workedMinutes != null && <View style={s.sheetRow}><Text style={s.sheetLabel}>일한 시간</Text><NumericText style={s.sheetValue}>{durationText(record.workedMinutes)}</NumericText></View>}
    </>}
    <ExceptionRow cover={value.cover} coverShift={value.coverShift} absence={value.absence} />
  </View>;
}

/** 하루 기록의 대타·쉰 날 줄(이름만, 금액 없음) */
export function exceptionText(cover: CoverMark | undefined, absence: AbsenceKind | undefined, coverShift?: PlannedShift): { label: string; text: string } | null {
  if (cover?.side === 'in') {
    const who = cover.counterpart ? `${cover.counterpart} 님 대신` : '동료 대신';
    // 본인 근무와 따로 맡은 대타 근무면 그 시각을 같이 보인다(위 근무표 줄은 본인 근무다).
    return { label: COVER_TEXT, text: coverShift ? `${plannedText(coverShift)} · ${who}` : who };
  }
  if (cover?.side === 'out') return { label: COVER_TEXT, text: cover.counterpart ? `${COVER_OFF_TEXT} · ${cover.counterpart} 님이 근무` : COVER_OFF_TEXT };
  if (absence) return { label: '쉰 날', text: ABSENCE_TEXT[absence] };
  return null;
}

function ExceptionRow({ cover, coverShift, absence }: { cover?: CoverMark; coverShift?: PlannedShift; absence?: AbsenceKind }) {
  const info = exceptionText(cover, absence, coverShift);
  if (!info) return null;
  return <View style={s.sheetRow}><Text style={s.sheetLabel}>{info.label}</Text><Text style={s.exceptionValue}>{info.text}</Text></View>;
}

export function PersonDaySheet({ value, today, onClose }: { value: PersonDay | null; today: string; onClose: () => void }) {
  return <WorkSheet visible={!!value} title={value ? personDayTitle(value) : ''} onClose={onClose}>
    {value && <PersonDayBody value={value} today={today} />}
  </WorkSheet>;
}

const s = StyleSheet.create({
  cellPast: { backgroundColor: Colors.gray100, borderColor: Colors.gray100 },
  cellTextPast: { color: Colors.gray500 },
  flex: { flex: 1, minWidth: 0 },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, paddingVertical: 20, textAlign: 'center' },
  sub: { fontSize: Type.sm, color: Colors.gray500, marginTop: 3 },
  boardHead: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 4 },
  nameCol: { width: 58, paddingRight: 4, justifyContent: 'center' },
  dayHead: { flex: 1, alignItems: 'center', paddingVertical: 4, marginHorizontal: 1.5, borderRadius: Radius.sm },
  dayHeadToday: { backgroundColor: Colors.action },
  dayLetter: { fontFamily: Fonts.wantedMedium, fontSize: 12, color: Colors.black },
  dayNumber: { fontSize: Type.md, fontWeight: '700', color: Colors.black },
  dayHeadTextToday: { color: Colors.white },
  boardRow: { flexDirection: 'row', alignItems: 'center', minHeight: 48, marginVertical: 2 },
  faded: { opacity: 0.3 },
  boardName: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.black },
  total: { fontSize: 11, color: Colors.gray500, marginTop: 1 },
  cell: { flex: 1, height: 44, marginHorizontal: 1.5, alignItems: 'center', justifyContent: 'center' },
  cellBox: { borderRadius: Radius.sm, borderWidth: 1.5, borderColor: Colors.white },
  cellDone: { backgroundColor: Colors.bg, borderColor: Colors.bg },
  cellTodayDone: { borderColor: Colors.pale },
  cellWorking: { backgroundColor: Colors.action, borderColor: Colors.action },
  cellPlanned: { backgroundColor: Colors.white, borderColor: Colors.gray300, borderStyle: 'dashed' },
  cellMissed: { backgroundColor: Colors.gray100, borderColor: Colors.gray100 },
  cellText: { fontSize: Type.base, fontWeight: '600', color: Colors.action },
  cellTextOn: { color: Colors.white },
  cellTextPlan: { color: Colors.gray600 },
  missedText: { fontFamily: Fonts.wantedMedium, fontSize: 11, color: Colors.gray500, textAlign: 'center' },
  coverMark: { fontFamily: Fonts.wantedSemiBold, fontSize: 9, lineHeight: 11, color: Colors.action },
  exceptionValue: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  offDot: { fontSize: Type.base, color: Colors.gray300 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 44, marginTop: 4 },
  moreText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray600 },
  legend: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  swatch: { width: 12, height: 12, borderRadius: 3, borderWidth: 1.5 },
  legendText: { fontFamily: Fonts.wantedRegular, fontSize: 12, color: Colors.gray500, marginRight: 6 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.homeBorder },
  sheetLabel: { width: 64, fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray600 },
  sheetValue: { fontSize: Type.lg, fontWeight: '700', color: Colors.black },
  sheetMuted: { fontSize: Type.md, fontWeight: '500', color: Colors.gray400 },
  workingText: { color: Colors.positive },
});
