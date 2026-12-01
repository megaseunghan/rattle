/**
 * 사장·점장 '오늘 | 이번 주'(시안 WORK E안).
 * 오늘: 오늘 근무표 순서로 사람마다 근무 중/예정/출근 전/퇴근했어요.
 * 이번 주: 사람 × 요일 근무표(월~일), 칸 숫자는 시간 소수 한 자리, 이름 아래 주 합계는 정확히.
 * 5명 + 흐린 6번째 줄 + 'n명 더 보기', 오늘 근무자 먼저. 근무표에는 이름·시간·출근 여부만(금액 없음).
 */
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../WorkSheet';
import { kstDateOf, kstTime, shortDateText, weekdayOf, WEEKDAY_LETTERS } from '../../../work/dates';
import { plannedText } from '../../../work/schedule';
import { BoardCell, BoardRow, CREW_STATUS_TEXT, durationText, hoursDecimal, Person, TodayCrewRow } from '../../../work/storeBoard';
import type { DayRecord } from '../../../work/records';

const VISIBLE_ROWS = 5;

// ─── 오늘 ────────────────────────────────────────────────
function recordLine(row: TodayCrewRow): string {
  const parts: string[] = [];
  if (row.planned) parts.push(`${row.carry ? '어제 ' : ''}${plannedText(row.planned)}`);
  if (row.record?.clockIn) parts.push(`${kstTime(row.record.clockIn.punched_at)} 출근`);
  if (row.status === 'left' && row.record?.clockOut) parts.push(`${kstTime(row.record.clockOut.punched_at)} 퇴근`);
  return parts.join(' · ');
}

export const TodayList = memo(function TodayList({ rows, onSelect }: { rows: readonly TodayCrewRow[]; onSelect: (row: TodayCrewRow) => void }) {
  if (!rows.length) return <Text style={s.empty}>오늘 근무표에 있는 사람이 없어요</Text>;
  return <View>
    {rows.map((row, index) => <Pressable key={`${row.person.employeeId}:${row.carry}`} accessibilityRole="button"
      accessibilityLabel={`${row.person.name} ${row.person.roleLabel}, ${recordLine(row)}, ${CREW_STATUS_TEXT[row.status]}`}
      onPress={() => onSelect(row)} style={({ pressed }) => [s.person, index > 0 && s.personBorder, pressed && s.pressed]}>
      <View style={s.avatar}><Text style={s.avatarText}>{row.person.name.slice(0, 1)}</Text></View>
      <View style={s.flex}>
        <View style={s.nameRow}>
          <Text style={s.name} numberOfLines={1}>{row.person.name}</Text>
          <Text style={[s.role, row.person.roleLabel === '점장' && s.roleManager]}>{row.person.roleLabel}</Text>
        </View>
        <NumericText style={s.sub} numberOfLines={1}>{recordLine(row)}</NumericText>
      </View>
      <Text style={[s.status, row.status === 'working' && s.statusOn]}>{CREW_STATUS_TEXT[row.status]}</Text>
    </Pressable>)}
  </View>;
});

// ─── 이번 주 ─────────────────────────────────────────────
function cellLabel(row: BoardRow, cell: BoardCell): string {
  const day = `${shortDateText(cell.date)}`;
  const text = { done: '근무함', working: '근무 중', planned: '예정', missed: '빠짐', noOut: '퇴근 기록 없음', past: '지난 근무표', off: '근무 없음' }[cell.state];
  return `${row.person.name} ${day} ${text}${cell.minutes != null && cell.state !== 'missed' && cell.state !== 'noOut' && cell.state !== 'off' ? ` ${durationText(cell.minutes)}` : ''}`;
}

function Cell({ row, cell, today, onPress }: { row: BoardRow; cell: BoardCell; today: string; onPress: () => void }) {
  const number = cell.minutes != null ? hoursDecimal(cell.minutes) : '';
  if (cell.state === 'off') return <View style={s.cell}><Text style={s.offDot}>·</Text></View>;
  return <Pressable accessibilityRole="button" accessibilityLabel={cellLabel(row, cell)} onPress={onPress}
    style={[s.cell, s.cellBox, cell.state === 'done' && s.cellDone, cell.state === 'working' && s.cellWorking,
      cell.state === 'planned' && s.cellPlanned, cell.state === 'past' && s.cellPast, (cell.state === 'missed' || cell.state === 'noOut') && s.cellMissed, cell.date === today && cell.state === 'done' && s.cellTodayDone]}>
    {cell.state === 'missed' || cell.state === 'noOut' ? <Text style={s.missedText}>빠짐</Text>
      : <NumericText style={[s.cellText, cell.state === 'working' && s.cellTextOn, cell.state === 'planned' && s.cellTextPlan, cell.state === 'past' && s.cellTextPast]} numberOfLines={1} adjustsFontSizeToFit>{number}</NumericText>}
  </Pressable>;
}

export interface WeekBoardProps {
  dates: readonly string[];
  today: string;
  rows: readonly BoardRow[];
  onSelect: (row: BoardRow, cell: BoardCell) => void;
}

export function WeekBoard({ dates, today, rows, onSelect }: WeekBoardProps) {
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
      {row.cells.map(cell => <Cell key={cell.date} row={row} cell={cell} today={today} onPress={() => onSelect(row, cell)} />)}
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

// ─── 사람·그날 시트 ───────────────────────────────────────
export interface PersonDay { person: Person; date: string; planned: BoardCell['planned']; record: DayRecord | null; minutes: number | null }

export function PersonDaySheet({ value, today, onClose }: { value: PersonDay | null; today: string; onClose: () => void }) {
  const record = value?.record ?? null;
  const future = !!value && value.date > today;
  const out = record?.clockOut && !record.working ? `${kstDateOf(record.clockOut.punched_at) > (value?.date ?? '') ? '익일 ' : ''}${kstTime(record.clockOut.punched_at)}` : record?.working ? '근무 중' : '기록 없음';
  return <WorkSheet visible={!!value} title={value ? `${value.person.name} · ${shortDateText(value.date)}` : ''} onClose={onClose}>
    {value && <View>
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
    </View>}
  </WorkSheet>;
}

const s = StyleSheet.create({
  cellPast: { backgroundColor: Colors.gray100, borderColor: Colors.gray100 },
  cellTextPast: { color: Colors.gray500 },
  flex: { flex: 1, minWidth: 0 },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, paddingVertical: 20, textAlign: 'center' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 8 },
  personBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder },
  pressed: { opacity: 0.7 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.gray700 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.black },
  role: { fontFamily: Fonts.wantedMedium, fontSize: 12, color: Colors.gray600, backgroundColor: Colors.gray100, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
  roleManager: { color: Colors.action, backgroundColor: Colors.tinted },
  sub: { fontSize: Type.sm, color: Colors.gray500, marginTop: 3 },
  status: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.gray600, backgroundColor: Colors.gray100, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5, overflow: 'hidden' },
  statusOn: { color: Colors.positive, backgroundColor: Colors.positiveBg },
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
  missedText: { fontFamily: Fonts.wantedMedium, fontSize: 11, color: Colors.gray500 },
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
