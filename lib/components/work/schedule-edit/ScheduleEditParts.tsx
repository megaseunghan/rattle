/** 근무표 편집(SCHED A안) 첫 화면 조각: 신청 안내, 요일별 인원, 사람 줄, 하단 저장 줄, 불러오는 중. */
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { Skeleton, SkeletonGroup } from '../../skeleton';
import { sameShift, WEEK_ORDER, WEEKDAY, weekTotalText, isInvalidShift, type Week } from '../../../work/scheduleEdit';
import type { EditPerson, SaveState } from '../../../hooks/useScheduleEdit';
import type { ScheduleWriteErrorCode } from '../../../services/schedule';

export function RequestNotice({ count, names, onOpen }: { count: number; names: readonly string[]; onOpen: () => void }) {
  const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` 외 ${names.length - 3}명` : '');
  return <Pressable accessibilityRole="button" accessibilityLabel={`이미 신청된 스케줄이 ${count}건 있어요, ${shown}, 확인하기`} onPress={onOpen}
    style={({ pressed }) => [s.notice, pressed && s.pressed]} testID="schedule-request-notice">
    <AppIcon name="information-circle-outline" size={20} color={Colors.gray500} />
    <View style={s.flex}>
      <Text style={s.noticeTitle}>이미 신청된 스케줄이 {count}건 있어요</Text>
      {!!shown && <Text style={s.noticeNames} numberOfLines={1}>{shown}</Text>}
    </View>
    <Text style={s.link}>확인하기</Text>
  </Pressable>;
}

export function DayCountCard({ counts, baseCounts, lowest }: { counts: readonly number[]; baseCounts: readonly number[]; lowest: number | null }) {
  return <View style={[s.card, s.dayCard]} accessibilityLabel={`요일별 근무 인원, ${WEEK_ORDER.map(day => `${WEEKDAY[day]} ${counts[day]}명`).join(', ')}`}
    accessible testID="schedule-day-counts">
    {WEEK_ORDER.map(day => {
      const changed = counts[day] !== baseCounts[day];
      const low = lowest != null && counts[day] === lowest;
      return <View key={day} style={s.dayCell}>
        <Text style={s.dayLetter}>{WEEKDAY[day]}</Text>
        <Text style={s.dayCount}>
          <NumericText style={[s.dayNumber, low && s.low, changed && s.blue]}>{counts[day]}</NumericText>
          <Text style={[s.dayUnit, low && s.low, changed && s.blue]}>명</Text>
        </Text>
      </View>;
    })}
  </View>;
}

function DayStrip({ week, base }: { week: Week; base: Week }) {
  return <Text style={s.strip} accessibilityLabel={`근무 요일 ${WEEK_ORDER.filter(day => week[day]).map(day => WEEKDAY[day]).join(', ') || '없음'}`}>
    {WEEK_ORDER.map(day => <Text key={day} style={[s.stripDay, !!week[day] && s.stripOn, !sameShift(week[day], base[day]) && s.blue]}>{WEEKDAY[day]} </Text>)}
  </Text>;
}

export function PersonRow({ person, week, base, hasRequest, changedCount, disabled, onPress }: {
  person: EditPerson; week: Week; base: Week; hasRequest: boolean; changedCount: number; disabled: boolean; onPress: () => void;
}) {
  const invalid = WEEK_ORDER.some(day => isInvalidShift(week[day]) && !sameShift(week[day], base[day]));
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    accessibilityHint={person.isSelfLocked ? '내 근무 요일 바꾸기 요청으로 가요' : `${person.name}님 근무표를 고쳐요`}
    style={({ pressed }) => [s.row, pressed && s.pressedRow]} testID={`schedule-person-${person.employeeId}`}>
    <View style={s.avatar}><Text style={s.avatarText}>{person.name.slice(0, 1)}</Text></View>
    <View style={s.flex}>
      <View style={s.nameLine}>
        <Text style={[s.name, person.isSelfLocked && s.nameLocked]} numberOfLines={1}>{person.name}</Text>
        {person.isSelfLocked ? <Text style={[s.chip, s.chipBlue]}>나</Text> : <Text style={s.chip}>{person.roleLabel}</Text>}
        {hasRequest && !person.isSelfLocked && <Text style={[s.chip, s.chipBlue]}>신청 있음</Text>}
      </View>
      <View style={s.subLine}>
        <DayStrip week={week} base={base} />
        {person.isSelfLocked ? <Text style={s.subText}>변경 신청으로 바꿔요</Text>
          : invalid ? <Text style={s.badText}>시간 확인</Text>
          : changedCount > 0 && <Text style={s.changedText}>{changedCount}곳 고침</Text>}
      </View>
    </View>
    {person.isSelfLocked ? <AppIcon name="chevron-forward" size={18} color={Colors.gray400} />
      : <View style={s.total}><NumericText style={s.totalValue}>{weekTotalText(week)}</NumericText><Text style={s.totalLabel}>한 주</Text></View>}
  </Pressable>;
}

const FAIL_TEXT: Partial<Record<ScheduleWriteErrorCode, string>> = {
  SCHEDULE_EMPLOYEE_NOT_FOUND: '퇴사했거나 목록에 없는 직원이 있어요. 목록을 다시 불러온 뒤 저장해 주세요.',
  SCHEDULE_ADMIN_REQUIRED: '근무표를 고칠 수 있는 권한이 없어요.',
  SCHEDULE_OWNER_REQUIRED: '점장 본인 근무는 변경 신청으로 바꿔요.',
  SCHEDULE_INVALID_CHANGES: '시간을 확인할 곳이 있어요. 고친 뒤 다시 저장해 주세요.',
  SCHEDULE_NOT_READY: '지금은 저장할 수 없어요. 잠시 후 다시 저장해 주세요.',
};

export function failText(save: SaveState): string {
  if (save.kind !== 'failed') return '';
  if (save.result.status === 'unknown') return '저장됐는지 확인하지 못했어요. 고친 내용은 그대로 있으니 다시 저장해 주세요.';
  const code = save.result.status === 'rejected' ? save.result.code : null;
  return (code && FAIL_TEXT[code]) || '고친 내용은 그대로 있어요. 다시 저장해 주세요.';
}

export function SaveBar({ count, invalid, save, bottomInset, onUndo, onSave, onRefresh }: {
  count: number; invalid: number; save: SaveState; bottomInset: number; onUndo: () => void; onSave: () => void; onRefresh: () => void;
}) {
  if (save.kind === 'needsRefresh') return <View style={[s.saveBar, { paddingBottom: Math.max(bottomInset, 12) + 8 }]} testID="schedule-save-bar">
    <View style={[s.notice, s.saveNotice]} accessibilityLiveRegion="polite">
      <AppIcon name="information-circle-outline" size={20} color={Colors.gray500} />
      <View style={s.flex}><Text style={s.noticeTitle}>저장했어요</Text><Text style={s.noticeBody}>바뀐 근무표를 불러오지 못했어요. 다시 불러와 주세요.</Text></View>
    </View>
    <Pressable accessibilityRole="button" onPress={onRefresh} style={s.saveButton} testID="schedule-refresh">
      <Text style={s.saveText}>다시 불러오기</Text>
    </Pressable>
  </View>;
  const saving = save.kind === 'saving';
  const failed = save.kind === 'failed';
  const disabled = !count || invalid > 0 || saving;
  return <View style={[s.saveBar, { paddingBottom: Math.max(bottomInset, 12) + 8 }]} testID="schedule-save-bar">
    {failed ? <View style={[s.notice, s.saveNotice]} accessibilityLiveRegion="polite">
      <AppIcon name="information-circle-outline" size={20} color={Colors.gray500} />
      <View style={s.flex}><Text style={s.noticeTitle}>저장하지 못했어요</Text><Text style={s.noticeBody}>{failText(save)}</Text></View>
    </View> : invalid > 0 ? <View style={s.info}><Text style={s.infoText}>시간을 확인할 곳이 <NumericText style={s.infoStrong}>{invalid}</NumericText>곳 있어요</Text></View>
      : count > 0 && !saving ? <View style={s.info}>
        <Text style={s.infoText}>고친 곳 <NumericText style={s.infoStrong}>{count}</NumericText>곳</Text>
        <Pressable accessibilityRole="button" onPress={onUndo} style={s.undo} testID="schedule-undo-all"><Text style={s.link}>모두 되돌리기</Text></Pressable>
      </View> : null}
    <Pressable accessibilityRole="button" accessibilityState={{ disabled, busy: saving }} disabled={disabled} onPress={onSave}
      style={[s.saveButton, disabled && !saving && s.saveOff, saving && s.saveBusy]} testID="schedule-save">
      {saving && <ActivityIndicator size="small" color={Colors.gray500} />}
      <Text style={[s.saveText, disabled && s.saveTextOff]}>{saving ? '저장하는 중이에요' : failed ? '다시 저장하기' : '저장하기'}</Text>
    </Pressable>
  </View>;
}

export function PeopleSkeleton() {
  return <SkeletonGroup label="근무표를 불러오는 중이에요" style={[s.card, s.list]}>
    {[0, 1, 2, 3, 4].map(index => <View key={index} style={[s.row, index > 0 && s.rowBorder]}>
      <Skeleton width={40} height={40} radius={20} />
      <View style={[s.flex, s.skeletonText]}><Skeleton width="45%" height={16} /><Skeleton width="70%" height={12} radius={6} /></View>
    </View>)}
  </SkeletonGroup>;
}

export const listStyles = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderRadius: 20 },
  list: { paddingVertical: 6 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.hairline },
});

const s = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.8 },
  card: listStyles.card,
  list: listStyles.list,
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: Colors.gray100, borderRadius: 14, padding: 12 },
  noticeTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.black, marginBottom: 2 },
  noticeNames: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray600 },
  noticeBody: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray600 },
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action, alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 4 },
  dayCard: { flexDirection: 'row', paddingVertical: 12, paddingHorizontal: 8 },
  dayCell: { flex: 1, alignItems: 'center', gap: 4 },
  dayLetter: { fontFamily: Fonts.wantedRegular, fontSize: 12, color: Colors.gray500 },
  dayCount: { textAlign: 'center' },
  dayNumber: { fontFamily: Fonts.geistSemiBold, fontSize: 17, color: Colors.black },
  dayUnit: { fontFamily: Fonts.wantedRegular, fontSize: 11, color: Colors.black },
  low: { color: Colors.gray400 },
  blue: { color: Colors.action },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 8, paddingLeft: 20, paddingRight: 16 },
  rowBorder: listStyles.rowBorder,
  pressedRow: { backgroundColor: Colors.gray50 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.gray100, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: Fonts.wantedBold, fontSize: Type.md, color: Colors.gray600 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.black },
  nameLocked: { color: Colors.gray600 },
  chip: { fontFamily: Fonts.wantedSemiBold, fontSize: 12, color: Colors.gray600, backgroundColor: Colors.gray100, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  chipBlue: { color: Colors.action, backgroundColor: Colors.bg },
  subLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6, marginTop: 3 },
  strip: { fontFamily: Fonts.wantedSemiBold, fontSize: 12.5, letterSpacing: 1 },
  stripDay: { color: Colors.gray300 },
  stripOn: { color: Colors.gray700 },
  subText: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  changedText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.action },
  badText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.sm, color: Colors.danger },
  total: { minWidth: 56, alignItems: 'flex-end', flexShrink: 1 },
  totalValue: { fontFamily: Fonts.geistSemiBold, fontSize: Type.md, color: Colors.black, textAlign: 'right' },
  totalLabel: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  skeletonText: { gap: 8 },
  saveBar: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: Colors.white, borderTopWidth: 1, borderTopColor: Colors.gray100, paddingTop: 10, paddingHorizontal: 16 },
  saveNotice: { marginBottom: 10 },
  info: { flexDirection: 'row', alignItems: 'center', minHeight: 36, marginTop: -4, gap: 8 },
  infoText: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray600 },
  infoStrong: { fontFamily: Fonts.geistSemiBold, color: Colors.black },
  undo: { marginLeft: 'auto', minHeight: 44, justifyContent: 'center' },
  saveButton: { minHeight: 52, borderRadius: 14, backgroundColor: Colors.action, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  saveOff: { backgroundColor: Colors.gray200 },
  saveBusy: { backgroundColor: Colors.gray100 },
  saveText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  saveTextOff: { color: Colors.gray400 },
});
