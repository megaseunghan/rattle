/**
 * S04 홈 근무표(2026-11-27 확정 시안): 이번 주 요일 줄 + 사람별 시간 막대(HH:MM–HH:MM), 직원/파트타이머 탭.
 * 요일 글자는 모두 검은색이고 고른 날만 파란 바탕이다. 직원·파트타이머는 저장된 고정 근무만 본다(2026-12-01 동료 근무 보기).
 * 사장·점장(2026-12-04 확정 시안 1안): 막대 옆에 실제 출근 상태 칩, 근무표 없이 출근한 사람은 초록 막대,
 * 줄을 누르면 그 사람 하루 기록 시트, 카드 아래 '한 주 기록 보기 · 근무표 편집'. 내 근무 탭은 본인 근무만 보인다.
 * 사람 줄만 좌우로 밀어 직원/파트타이머를 바꾼다(요일 줄·시간축·아래 줄은 고정, 손익 칸과 같은 방식).
 * 대타(결원·대타 시안 M1): 맡은 사람 줄에 칩 '대타' + '○○ 님 대신', 쉬는 사람은 막대 대신 회색 '대타로 쉼'(빠짐·출근 전 아님).
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Type } from '../../../../constants/designTokens';
import { useAuth } from '../../../contexts/AuthContext';
import { useHomeWeekSchedule } from '../../../hooks/useHomeWeekSchedule';
import { useManagerCrew } from '../../../hooks/useManagerCrew';
import { useStoreDayExceptions } from '../../../hooks/useShiftCover';
import { COVER_OFF_TEXT, COVER_TEXT, indexDayExceptions } from '../../../work/schedule';
import { CHECKING_TEXT } from '../../../work/monthCalendar';
import { getErrorMessage } from '../../../utils/error';
import { AppIcon } from '../../../icons/AppIcon';
import type { PersonDay } from '../../../work/storeBoard';
import { ErrorMessage } from '../../ErrorMessage';
import { Skeleton, SkeletonGroup } from '../../skeleton';
import { NumericText } from '../../ui/NumericText';
import { PersonDaySheet } from '../../work/store/StoreBoardViews';
import { HomeSectionHeader } from '../HomeSectionHeader';
import { SwipePages } from '../SwipePages';
import { crewRowKey, managerDay, withCoverRows, type BarTone, type CoverCrewRow, type CrewStatusInfo } from './crewStatus';
import { WeekRecordSheet } from './WeekRecordSheet';
import {
  axisRange, axisTicks, carryoverForToday, crewForDay, kstNow, position, previousDate, shiftState, weekDays,
  type CrewRow, type CrewType, type ShiftState, type WeekDay,
} from './weekSchedule';

const LIMIT = 6;
const NAME_WIDTH = 52;
const CHIP_WIDTH = 68;
const TYPES: readonly CrewType[] = ['staff', 'part'];
const TYPE_LABEL: Record<CrewType, string> = { staff: '직원', part: '파트타이머' };

function useKstNow(active: boolean) {
  const [now, setNow] = useState(() => ({ ...kstNow(), ms: Date.now() }));
  useEffect(() => {
    if (!active) return;
    const tick = () => { const ms = Date.now(); setNow({ ...kstNow(ms), ms }); };
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export interface HomeWeekScheduleProps {
  active: boolean;
  refreshKey: number;
}

/** 새벽에 같은 사람이 어제·오늘 두 줄일 수 있으니 인원은 사람 기준으로 센다. 대타로 쉬는 사람은 세지 않는다. */
function headcount(rows: readonly CoverCrewRow[]): number {
  return new Set(rows.filter(row => !row.coverOff).map(row => row.employeeId)).size;
}

export function HomeWeekSchedule({ active, refreshKey }: HomeWeekScheduleProps) {
  const { store, user, canManageStore, realRole, devPreviewMode } = useAuth();
  // 관리자 미리보기(직원 화면 보기) 중에는 직원이 보는 모습 그대로 둔다.
  const managing = canManageStore && !(realRole === 'admin' && devPreviewMode !== 'self');
  const query = useHomeWeekSchedule(active, refreshKey);
  const now = useKstNow(active);
  const days = useMemo(() => weekDays(now.date), [now.date]);
  const [selected, setSelected] = useState(now.date);
  const [type, setType] = useState<CrewType>('staff');
  const [expanded, setExpanded] = useState(false);
  const [personDay, setPersonDay] = useState<PersonDay | null>(null);
  const [weekSheet, setWeekSheet] = useState(false);
  useEffect(() => { setSelected(now.date); setType('staff'); setExpanded(false); setPersonDay(null); setWeekSheet(false); }, [now.date, store?.id, user?.id]);
  const day = days.find(item => item.date === selected) ?? days.find(item => item.kind === 'today')!;
  const schedules = query.data ?? [];
  // 사장·점장만: 이번 주(어제 시작한 익일 근무를 위해 월요일 전날부터) 출퇴근 기록으로 실제 상태를 붙인다.
  const staff = useManagerCrew(active && managing, previousDate(days[0].date), now.date, now.date, now.ms, refreshKey);
  // 이번 주 대타·쉰 날 예외. 동료에게는 대타 줄만 온다. 서버 적용 전이면 빈 목록(지금 화면 그대로).
  const dayExceptions = useStoreDayExceptions(days[0].date, days[6].date, active);
  const exceptionRows = dayExceptions.exceptions;
  const exceptions = useMemo(() => indexDayExceptions(exceptionRows), [exceptionRows]);
  const typeOf = useMemo(() => {
    const types = new Map<string, CrewType>(schedules.map(item => [item.employee_id, item.employment_type === 'part_time' ? 'part' : 'staff']));
    return (id: string): CrewType | null => types.get(id) ?? (staff.employmentOf.has(id) ? staff.employmentOf.get(id) === 'part_time' ? 'part' : 'staff' : null);
  }, [schedules, staff.employmentOf]);
  const weekRows = useMemo(() => days.flatMap(item => withCoverRows(crewForDay(schedules, item.dow), exceptionRows ?? [], item.date, typeOf)), [days, schedules, exceptionRows, typeOf]);
  const isToday = day.kind === 'today';
  const isYesterday = day.date === previousDate(now.date);
  const crew: CoverCrewRow[] = useMemo(() => withCoverRows([
    ...(isToday ? carryoverForToday(schedules, day.dow, now.minutes) : []),
    ...crewForDay(schedules, day.dow),
  ], exceptionRows ?? [], day.date, typeOf), [schedules, day.dow, day.date, isToday, now.minutes, exceptionRows, typeOf]);
  const managed = useMemo(() => !managing || staff.loading || staff.failed ? null : managerDay({
    people: staff.people, crew, date: day.date, kind: day.kind, today: now.date, nowMinutes: now.minutes, records: staff.records, tracks: staff.tracks,
    typeOf: id => staff.employmentOf.get(id) === 'part_time' ? 'part' : 'staff', exceptions,
  }), [managing, staff.loading, staff.failed, staff.people, staff.records, staff.tracks, staff.employmentOf, crew, day.date, day.kind, now.date, now.minutes, exceptions]);
  const rows: CoverCrewRow[] = managed ? [...crew, ...managed.extras] : crew;
  // 근무표 없이 출근한 시각이 근무표 시간 밖이어도 막대가 사라지지 않게 그날 추가 줄까지 넣어 시간축을 정한다.
  const extras = managed?.extras;
  const range = useMemo(() => axisRange(extras?.length ? [...weekRows, ...extras] : weekRows), [weekRows, extras]);
  // 대타 표시가 늦게 붙어 쉬는 사람이 근무하는 것처럼 잠깐 보이지 않게 예외까지 받은 뒤 그린다.
  const ready = !!query.data && !dayExceptions.loading;
  const counts = ready ? { staff: headcount(rows.filter(row => row.type === 'staff')), part: headcount(rows.filter(row => row.type === 'part')) } : null;
  const list = rows.filter(row => row.type === type);
  const shownIds = new Set(list.slice(0, LIMIT).map(row => row.employeeId));
  const hiddenPeople = new Set(list.slice(LIMIT).map(row => row.employeeId).filter(id => !shownIds.has(id))).size;
  const selectType = (next: CrewType) => { setType(next); setExpanded(false); };
  const renderType = (crewType: CrewType) => {
    const pageRows = rows.filter(row => row.type === crewType);
    const shown = expanded && crewType === type ? pageRows : pageRows.slice(0, LIMIT);
    if (!pageRows.length) return <Text style={styles.empty}>이날은 {TYPE_LABEL[crewType]} 근무가 없어요</Text>;
    return <View accessibilityRole="list">
      {shown.map(row => {
        const found = managed?.status.get(crewRowKey(row)) ?? null;
        // 대타·쉰 날 표시를 못 받았으면 대타로 쉰 사람일 수 있으니 '빠짐'을 '확인 중'으로 낮춘다.
        const info = found && dayExceptions.error && found.bar === 'miss' ? { ...found, text: CHECKING_TEXT, chip: 'plan' as const } : found;
        return <CrewBar key={crewRowKey(row)} row={row} range={range} state={shiftState(row, day.kind, now.minutes, isYesterday)}
          managing={managing} statusPending={managing && staff.loading} info={info} onOpen={info ? () => setPersonDay(info.day) : undefined} />;
      })}
    </View>;
  };
  return <View style={styles.root}>
    <HomeSectionHeader title="근무표" tabsLabel="근무자 구분" selected={type} onSelect={selectType}
      tabs={[{ id: 'staff', label: '직원', count: counts?.staff ?? null }, { id: 'part', label: '파트타이머', count: counts?.part ?? null }]} />
    <View style={styles.card} testID="home-week-schedule">
      <WeekStrip days={days} selected={day.date} onSelect={date => { setSelected(date); setExpanded(false); }} />
      {query.isError && !query.data ? <ErrorMessage message={getErrorMessage(query.error, '근무표를 불러오지 못했어요.')} onRetry={() => { void query.refetch(); }} />
        : <>
          <Axis range={range} managing={managing} />
          {managing && staff.failed && <View style={styles.statusFailed}>
            <Text style={styles.statusFailedText}>출근 상태를 불러오지 못했어요</Text>
            <Pressable accessibilityRole="button" onPress={staff.retry} style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}>
              <Text style={styles.linkText}>다시 불러오기</Text>
            </Pressable>
          </View>}
          {!!dayExceptions.error && <View style={styles.statusFailed}>
            <Text style={styles.statusFailedText}>대타 표시를 불러오지 못했어요</Text>
            <Pressable accessibilityRole="button" onPress={() => { void dayExceptions.refetch(); }} style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}>
              <Text style={styles.linkText}>다시 불러오기</Text>
            </Pressable>
          </View>}
          {!ready ? <CrewSkeleton /> : <SwipePages pages={TYPES} selected={type} onChange={selectType} renderPage={renderType}
            testID="home-week-schedule-pages" accessibilityLabel={`${TYPE_LABEL[type]} 근무, 좌우로 밀어 직원과 파트타이머를 바꿔요`} />}
          {list.length > LIMIT && <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}
            style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
            <Text style={styles.moreText}>{expanded ? '접기' : hiddenPeople ? `${hiddenPeople}명 더 보기` : '더 보기'}</Text>
            <AppIcon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gray600} accessible={false} />
          </Pressable>}
        </>}
      {managing && <View style={styles.foot}>
        <Pressable accessibilityRole="button" accessibilityHint="사람과 요일별 실제 출근 기록을 봐요" onPress={() => setWeekSheet(true)}
          style={({ pressed }) => [styles.footButton, pressed && styles.pressed]}>
          <Text style={styles.footText}>한 주 기록 보기</Text>
        </Pressable>
        <Text style={styles.footDot} accessible={false}>·</Text>
        <Pressable accessibilityRole="button" accessibilityHint="직원 근무표를 고치고 스케줄 변경 신청을 확인해요" onPress={() => router.push('/schedule-edit')}
          style={({ pressed }) => [styles.footButton, pressed && styles.pressed]}>
          <Text style={styles.footText}>근무표 편집</Text>
        </Pressable>
      </View>}
    </View>
    {managing && <PersonDaySheet value={personDay} today={now.date} onClose={() => setPersonDay(null)} />}
    {managing && <WeekRecordSheet visible={weekSheet} today={now.date} nowMs={now.ms} onClose={() => setWeekSheet(false)} />}
  </View>;
}

function WeekStrip({ days, selected, onSelect }: { days: readonly WeekDay[]; selected: string; onSelect: (date: string) => void }) {
  return <View style={styles.strip}>
    {days.map(day => {
      const on = day.date === selected;
      return <Pressable key={day.date} accessibilityRole="button" accessibilityState={{ selected: on }}
        accessibilityLabel={`${day.letter}요일${day.kind === 'today' ? ', 오늘' : ''}`} onPress={() => onSelect(day.date)}
        style={({ pressed }) => [styles.day, on && styles.daySelected, pressed && styles.pressed]}>
        <Text style={[styles.dayLetter, on && styles.onText]}>{day.letter}</Text>
        <Text style={[styles.today, on && styles.onText]}>{day.kind === 'today' ? '오늘' : ''}</Text>
      </Pressable>;
    })}
  </View>;
}

function Axis({ range, managing }: { range: { start: number; end: number }; managing: boolean }) {
  const span = range.end - range.start;
  return <View style={[styles.axis, managing && styles.axisManaging]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {axisTicks(range).map(tick => <NumericText key={tick.minutes}
      style={[styles.tick, { left: `${(tick.minutes - range.start) / span * 100}%` }]}>{tick.label}</NumericText>)}
  </View>;
}

const STATE_LABEL: Partial<Record<ShiftState, string>> = { on: ', 근무 중', done: ', 퇴근' };
/** 화면 읽기용. 익일 근무는 끝 시각 앞에 '다음 날'(어제부터 이어진 줄은 '오늘')을 붙인다. */
function spokenRange(row: CrewRow): string {
  if (!row.label.includes('–')) return row.label;
  const [from, to] = row.label.replace(/^어제 /, '').split('–');
  const prefix = row.end <= 24 * 60 ? '' : row.carry ? '오늘 ' : '다음 날 ';
  return `${row.carry ? '어제 ' : ''}${from}부터 ${prefix}${to}까지`;
}

const SHIFT_TONE: Record<ShiftState, BarTone> = { on: 'on', done: 'done', wait: 'plan', plan: 'plan' };

interface CrewBarProps {
  row: CoverCrewRow;
  range: { start: number; end: number };
  state: ShiftState;
  managing: boolean;
  statusPending: boolean;
  info: CrewStatusInfo | null;
  onOpen?: () => void;
}

/** 대타 줄 설명: '김하늘 님 대신' */
export function coverCaption(row: Pick<CoverCrewRow, 'cover'>): string | null {
  if (row.cover?.side !== 'in') return null;
  return row.cover.counterpart ? `${row.cover.counterpart} 님 대신` : '동료 대신';
}

function CrewBar({ row, range, state, managing, statusPending, info, onOpen }: CrewBarProps) {
  const tone = info?.bar ?? SHIFT_TONE[state];
  const caption = coverCaption(row);
  // 시간을 알 수 없는 줄은 근무표 시각으로 상태를 짐작하지 않는다(관리자는 실제 기록 상태만 붙인다).
  const status = row.coverOff ? '' : managing ? info?.text ? `, ${info.text}` : '' : row.unknown ? '' : STATE_LABEL[state] ?? '';
  const when = row.coverOff ? COVER_OFF_TEXT : row.unknown ? row.label : spokenRange(row);
  const spoken = `${row.name}, ${TYPE_LABEL[row.type]}, ${caption ? `${COVER_TEXT}, ${caption}, ` : ''}${when}${status}`;
  const { left, width } = position(range, row);
  const bar = <View style={[styles.track, caption && styles.trackCover]}>
    <View style={[styles.bar, BAR_STYLE[tone], { left: `${left * 100}%`, width: `${width * 100}%` }]}>
      <NumericText style={[styles.barText, BAR_TEXT[tone]]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{row.label}</NumericText>
    </View>
  </View>;
  const content = <>
    <Text style={[styles.crewName, row.coverOff && styles.offName]} numberOfLines={1}>{row.name}</Text>
    {row.coverOff ? <View style={[styles.track, styles.unknownTrack]}><Text style={styles.offText} numberOfLines={1}>{COVER_OFF_TEXT}</Text></View>
      : row.unknown ? <View style={[styles.track, styles.unknownTrack]}><Text style={styles.unknownText} numberOfLines={1}>{row.label}</Text></View>
      : caption ? <View style={styles.coverCol}>
        {bar}
        <View style={styles.coverLine}><Text style={styles.coverChip}>{COVER_TEXT}</Text><Text style={styles.coverText} numberOfLines={1}>{caption}</Text></View>
      </View> : bar}
    {managing && <View style={styles.chipBox}>
      {row.coverOff ? null : info?.text ? <Text style={[styles.chip, CHIP_STYLE[info.chip]]} numberOfLines={1}>{info.text}</Text>
        : statusPending ? <Skeleton width={44} height={20} radius={9} /> : null}
    </View>}
  </>;
  const rowStyle = [styles.crewRow, (managing || caption) && styles.crewRowManaging];
  if (onOpen) return <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint="그날 출퇴근 기록을 열어요" onPress={onOpen}
    style={({ pressed }) => [...rowStyle, styles.crewRowManaging, pressed && styles.pressed]}>{content}</Pressable>;
  return <View style={rowStyle} accessible accessibilityLabel={spoken}>{content}</View>;
}

function CrewSkeleton() {
  return <SkeletonGroup label="근무표를 불러오는 중이에요">
    {[[0, 0.6], [0.08, 0.6], [0.15, 0.6], [0.3, 0.68]].map(([left, width], index) => <View key={index} style={styles.crewRow}>
      <View style={styles.crewNameBox}><Skeleton width={28} height={12} /></View>
      <View style={styles.track}><Skeleton width={`${width * 100}%`} height={22} radius={6} style={{ position: 'absolute', left: `${left * 100}%`, top: 4 }} /></View>
    </View>)}
  </SkeletonGroup>;
}

const styles = StyleSheet.create({
  root: { gap: 4 },
  card: { ...CardStyle, padding: 14, gap: 6 },
  strip: { flexDirection: 'row', gap: 2 },
  day: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  daySelected: { backgroundColor: Colors.action },
  dayLetter: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, lineHeight: 20, color: Colors.black },
  today: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.xs, lineHeight: 13, minHeight: 13, color: Colors.action },
  onText: { color: Colors.white },
  axis: { height: 16, marginLeft: NAME_WIDTH, marginRight: 14, marginTop: 4 },
  axisManaging: { marginRight: 14 + CHIP_WIDTH },
  tick: { position: 'absolute', fontSize: Type.xs, color: Colors.gray500, transform: [{ translateX: -4 }] },
  crewRow: { flexDirection: 'row', alignItems: 'center', height: 32 },
  crewRowManaging: { height: 44 },
  crewName: { width: NAME_WIDTH, paddingRight: 6, fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.black },
  crewNameBox: { width: NAME_WIDTH },
  track: { flex: 1, height: 30, marginRight: 14 },
  // 상태 칩 자리만큼 막대가 짧아져도 시간 글자가 잘리지 않게 좁으면 글자를 조금 줄인다(최대 80%).
  bar: { position: 'absolute', top: 2, bottom: 2, borderRadius: 6, justifyContent: 'center', paddingHorizontal: 5, overflow: 'hidden' },
  barText: { fontSize: Type.xs, fontWeight: '600' },
  chipBox: { width: CHIP_WIDTH, alignItems: 'flex-end', justifyContent: 'center' },
  chip: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, borderRadius: 9, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden' },
  unknownTrack: { justifyContent: 'center' },
  offName: { color: Colors.gray500 },
  offText: { fontFamily: Fonts.wantedMedium, fontSize: Type.xs, color: Colors.gray500 },
  coverCol: { flex: 1, marginRight: 14, justifyContent: 'center' },
  trackCover: { flex: 0, height: 24, marginRight: 0 },
  coverLine: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 16 },
  coverChip: { fontFamily: Fonts.wantedSemiBold, fontSize: 10, lineHeight: 14, color: Colors.action, backgroundColor: Colors.tinted, borderRadius: 4, paddingHorizontal: 4, overflow: 'hidden' },
  coverText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.xs, lineHeight: 14, color: Colors.gray500 },
  unknownText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.xs, color: Colors.gray600 },
  empty: { paddingVertical: 18, textAlign: 'center', fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  more: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  moreText: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.gray600 },
  statusFailed: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 4 },
  statusFailedText: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  textButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  linkText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.homeBorder, marginTop: 4 },
  footButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
  footText: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.gray600 },
  footDot: { fontSize: Type.sm, color: Colors.gray300 },
  pressed: { opacity: 0.7 },
});

const BAR_STYLE = StyleSheet.create({
  on: { backgroundColor: Colors.action },
  plan: { backgroundColor: Colors.bg },
  late: { backgroundColor: Colors.white, borderWidth: 1.5, borderStyle: 'dashed', borderColor: Colors.action },
  done: { backgroundColor: Colors.gray100 },
  miss: { backgroundColor: Colors.white, borderWidth: 1.5, borderStyle: 'dashed', borderColor: Colors.gray300 },
  extra: { backgroundColor: Colors.positiveBg },
});
const BAR_TEXT = StyleSheet.create({
  on: { color: Colors.white },
  plan: { color: Colors.action },
  late: { color: Colors.action },
  done: { color: Colors.gray500 },
  miss: { color: Colors.gray400 },
  extra: { color: Colors.positive },
});
const CHIP_STYLE = StyleSheet.create({
  on: { backgroundColor: Colors.positiveBg, color: Colors.positive },
  late: { backgroundColor: Colors.tinted, color: Colors.action },
  done: { backgroundColor: Colors.gray100, color: Colors.gray600 },
  plan: { color: Colors.gray400, paddingRight: 2 },
});
