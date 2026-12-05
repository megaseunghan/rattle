/**
 * 홈 근무표 '한 주 기록 보기'(2026-12-04 확정 시안 B안, 사장·점장만): 예전 내 근무 '이번 주' 사람 × 요일 표를 시트로.
 * ‹ › 로 지난 26주·다음 4주. 칸을 누르면 같은 시트 안에서 그 사람 하루 기록(뒤로 ‹)으로 간다 — iOS 시트 겹침을 피한다.
 * 열려 있을 때만 그 주 기록을 받는다. 대타·쉰 날 예외도 같이 받아 '대타로 쉼'을 빠짐으로 보이지 않는다.
 * 예외를 못 받으면 표는 그대로 그리고, 한 줄로 알린 뒤 기록 없는 지난 근무를 '확인 중'으로 둔다.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { useManagerCrew } from '../../../hooks/useManagerCrew';
import { useStoreDayExceptions } from '../../../hooks/useShiftCover';
import { indexDayExceptions } from '../../../work/schedule';
import { addDays, dotDateText, mondayOf, weekDates } from '../../../work/dates';
import { buildBoard, type PersonDay } from '../../../work/storeBoard';
import { Skeleton, SkeletonGroup } from '../../skeleton';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../../work/WorkSheet';
import { PersonDayBody, personDayTitle, WeekBoard } from '../../work/store/StoreBoardViews';

export const WEEKS_BACK = 26;
export const WEEKS_AHEAD = 4;

export function WeekRecordSheet({ visible, today, nowMs, onClose }: { visible: boolean; today: string; nowMs: number; onClose: () => void }) {
  const thisMonday = mondayOf(today);
  const [monday, setMonday] = useState(thisMonday);
  const [detail, setDetail] = useState<PersonDay | null>(null);
  useEffect(() => { if (visible) { setMonday(thisMonday); setDetail(null); } }, [visible, thisMonday]);
  const dates = useMemo(() => weekDates(monday), [monday]);
  const crew = useManagerCrew(visible, monday, addDays(monday, 6), today, nowMs);
  const dayExceptions = useStoreDayExceptions(dates[0], dates[6], visible);
  const exceptions = useMemo(() => indexDayExceptions(dayExceptions.exceptions), [dayExceptions.exceptions]);
  const board = useMemo(() => buildBoard(crew.people, dates, today, crew.records, crew.tracks, exceptions).filter(row => row.cells.some(cell => cell.state !== 'off')),
    [crew.people, dates, today, crew.records, crew.tracks, exceptions]);
  const exceptionsFailed = !!dayExceptions.error;
  return <WorkSheet visible={visible} title={detail ? personDayTitle(detail) : '한 주 기록'} onClose={onClose} onBack={detail ? () => setDetail(null) : undefined}>
    {detail ? <PersonDayBody value={detail} today={today} /> : <View>
      <View style={s.weekNav}>
        <Pressable accessibilityRole="button" accessibilityLabel="지난주" disabled={monday <= addDays(thisMonday, -7 * WEEKS_BACK)}
          onPress={() => setMonday(value => addDays(value, -7))} style={({ pressed }) => [s.navButton, pressed && s.pressed]}>
          <AppIcon name="chevron-back" size={20} color={Colors.black} />
        </Pressable>
        <NumericText style={s.weekText}>{dotDateText(dates[0])}–{dotDateText(dates[6])}</NumericText>
        <Pressable accessibilityRole="button" accessibilityLabel="다음 주" disabled={monday >= addDays(thisMonday, 7 * WEEKS_AHEAD)}
          onPress={() => setMonday(value => addDays(value, 7))} style={({ pressed }) => [s.navButton, pressed && s.pressed]}>
          <AppIcon name="chevron-forward" size={20} color={Colors.black} />
        </Pressable>
      </View>
      {exceptionsFailed && !crew.failed && <View style={s.inline}>
        <Text style={s.muted}>대타·쉰 날 표시를 불러오지 못했어요</Text>
        <Pressable accessibilityRole="button" onPress={() => void dayExceptions.refetch()} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View>}
      {crew.failed ? <View style={s.inline}>
        <Text style={s.muted}>근무 기록을 불러오지 못했어요</Text>
        <Pressable accessibilityRole="button" onPress={crew.retry} style={s.retry}><Text style={s.link}>다시 불러오기</Text></Pressable>
      </View> : crew.loading || dayExceptions.loading ? <SkeletonGroup label="근무 기록 불러오는 중" style={s.skeleton}>
        {[0, 1, 2, 3].map(index => <View key={index} style={s.skeletonRow}><Skeleton width={44} height={14} /><Skeleton width="80%" height={36} radius={8} /></View>)}
      </SkeletonGroup> : <WeekBoard dates={dates} today={today} rows={board} uncertain={exceptionsFailed}
        onSelect={(row, cell) => setDetail({ person: row.person, date: cell.date, planned: cell.planned, record: cell.record, minutes: cell.minutes,
          ...(cell.cover ? { cover: cell.cover } : {}), ...(cell.coverShift ? { coverShift: cell.coverShift } : {}), ...(cell.absence ? { absence: cell.absence } : {}) })} />}
    </View>}
  </WorkSheet>;
}

const s = StyleSheet.create({
  weekNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  navButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  weekText: { fontSize: Type.md, fontWeight: '700', color: Colors.black },
  inline: { paddingVertical: 12, gap: 2 },
  muted: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, color: Colors.action },
  skeleton: { gap: 12, paddingVertical: 6 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
