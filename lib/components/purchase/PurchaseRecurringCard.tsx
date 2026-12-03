/* design-system: DESIGN.md — 매입 등록 맨 아래 '고정 지출에 추가'(S29 v2 2026-11-30, 사장·점장·정규직 — 권한 표 ③ 2026-12-03).
 * 켜면 '매달 나가는 날' 줄이 생기고, 누르면 날짜 판(1~29일·말일, 30·31일은 취소선). 정규직은 회색 안내 한 줄만. */
import { useEffect, useState } from 'react';
import { StyleSheet, Switch, type LayoutChangeEvent, Text, TouchableOpacity, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { AppIcon } from '../../icons/AppIcon';
import { REPEAT_LAST_DAY, repeatDayLabel } from '../../utils/purchaseRecurring';
import { LedgerNote } from '../ledger/LedgerNote';
import { TitledSheet } from '../ui/TitledSheet';

const COLUMNS = 7;
const NUMBERED_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

export function PurchaseRecurringCard({ canAdd, day, defaultDay, startMonthLabel, onChange, disabled = false }: {
  canAdd: boolean;
  /** null이면 넣지 않음 */
  day: number | null;
  /** 예: '1월' — 이 달부터 비용 달력에 예정으로 보인다 */
  startMonthLabel: string;
  /** 켤 때 미리 고를 날(산 날, 30·31일이면 말일) */
  defaultDay: number;
  onChange: (day: number | null) => void;
  disabled?: boolean;
}) {
  const [sheet, setSheet] = useState(false);
  useEffect(() => { if (disabled) setSheet(false); }, [disabled]);
  if (!canAdd) return <LedgerNote text="고정 지출은 사장·점장·직원이 넣을 수 있어요" />;
  const on = day !== null;
  return <View style={styles.card} accessibilityLabel="고정 지출에 추가">
    <TouchableOpacity accessibilityRole="switch" accessibilityState={{ checked: on, disabled }} accessibilityLabel="고정 지출에 추가"
      accessibilityHint={on ? `${startMonthLabel}부터 매달 ${repeatDayLabel(day)}에 비용 고정비로 넣어요` : '매달 같은 날 나가면 비용 고정비로도 넣어요'}
      disabled={disabled} onPress={() => onChange(on ? null : defaultDay)} style={styles.row}>
      <View style={styles.icon}><AppIcon name="repeat-outline" size={20} color={Colors.action} /></View>
      <View style={styles.text}>
        <Text style={styles.title}>고정 지출에 추가</Text>
        <Text style={styles.sub}>{on ? `${startMonthLabel}부터 비용 달력에 예정으로 보여요` : "매달 같은 날 나가면 비용 '고정비'로도 넣어요"}</Text>
      </View>
      <Switch value={on} disabled={disabled} onValueChange={next => onChange(next ? defaultDay : null)} trackColor={{ true: Colors.action, false: Colors.gray200 }}
        accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
    </TouchableOpacity>
    {on && <TouchableOpacity accessibilityRole="button" accessibilityLabel={`매달 나가는 날 ${repeatDayLabel(day)}, 눌러서 바꾸기`} disabled={disabled}
      onPress={() => setSheet(true)} style={styles.dayRow}>
      <Text style={styles.dayKey}>매달 나가는 날</Text>
      <View style={styles.dayValue}><Text style={styles.dayText}>{repeatDayLabel(day)}</Text><AppIcon name="chevron-forward" size={16} color={Colors.action} /></View>
    </TouchableOpacity>}
    <RepeatDaySheet visible={sheet} value={day ?? REPEAT_LAST_DAY} startMonthLabel={startMonthLabel} onClose={() => setSheet(false)}
      onDone={next => { setSheet(false); onChange(next); }} />
  </View>;
}

function RepeatDaySheet({ visible, value, startMonthLabel, onClose, onDone }: {
  visible: boolean; value: number; startMonthLabel: string; onClose: () => void; onDone: (day: number) => void;
}) {
  const [picked, setPicked] = useState(value);
  const [boardWidth, setBoardWidth] = useState(0);
  useEffect(() => { if (visible) setPicked(value); }, [visible, value]);
  // 한 줄에 7칸. 판 너비를 재서 칸 너비를 정한다(320pt에서도 넘치지 않게).
  const cell = boardWidth ? Math.floor((boardWidth - CELL_GAP * (COLUMNS - 1)) / COLUMNS) : 0;
  const size = cell ? { width: cell } : styles.cellUnmeasured;
  const wide = cell ? { width: cell * 2 + CELL_GAP } : styles.cellUnmeasured;
  return <TitledSheet visible={visible} title="매달 며칠에 나가나요?" onClose={onClose}>
    <Text style={styles.sheetBody}>{startMonthLabel}부터 고른 날에 비용 달력에 예정으로 보여요.</Text>
    <View style={styles.board} onLayout={(event: LayoutChangeEvent) => setBoardWidth(event.nativeEvent.layout.width)}>
      {NUMBERED_DAYS.map(d => {
        const blocked = d > 29;
        const selected = !blocked && picked === d;
        return <TouchableOpacity key={d} accessibilityRole="button" accessibilityLabel={blocked ? `${d}일, 고를 수 없어요` : `${d}일`}
          accessibilityState={{ selected, disabled: blocked }} disabled={blocked} onPress={() => setPicked(d)} hitSlop={CELL_SLOP}
          style={[styles.cell, size, selected && styles.cellOn, blocked && styles.cellBlocked]}>
          <Text style={[styles.cellText, selected && styles.cellTextOn, blocked && styles.cellTextBlocked]}>{d}</Text>
        </TouchableOpacity>;
      })}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="말일" accessibilityState={{ selected: picked === REPEAT_LAST_DAY }}
        onPress={() => setPicked(REPEAT_LAST_DAY)} style={[styles.cell, wide, picked === REPEAT_LAST_DAY && styles.cellOn]}>
        <Text style={[styles.cellWideText, picked === REPEAT_LAST_DAY && styles.cellTextOn]}>말일</Text>
      </TouchableOpacity>
    </View>
    <Text style={styles.hint}>30·31일이 없는 달이 있어서 말일로 골라요.</Text>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="매달 나가는 날 고르기 완료" style={styles.done} onPress={() => onDone(picked)}>
      <Text style={styles.doneText}>완료</Text>
    </TouchableOpacity>
  </TitledSheet>;
}

// 칸 사이 간격을 좁히고 간격 절반만큼 눌리는 범위를 넓혀 320pt에서도 칸마다 약 40pt를 누를 수 있게 한다(375pt 이상은 칸 자체가 44pt).
const CELL_GAP = 4;
const CELL_SLOP = { left: CELL_GAP / 2, right: CELL_GAP / 2, top: CELL_GAP / 2, bottom: CELL_GAP / 2 };
const styles = StyleSheet.create({
  card: { backgroundColor: Colors.white, borderRadius: 20, padding: 12, marginBottom: 16 },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 2 },
  icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.tinted, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0 },
  title: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.black },
  sub: { marginTop: 2, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500 },
  dayRow: { minHeight: 48, marginTop: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 4, borderRadius: 12, backgroundColor: Colors.gray50 },
  dayKey: { fontFamily: Fonts.wantedMedium, fontSize: 15, color: Colors.black },
  dayValue: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  dayText: { fontFamily: Fonts.wantedSemiBold, fontSize: 15, color: Colors.action },
  sheetBody: { marginBottom: 8, fontFamily: Fonts.wantedRegular, fontSize: 14, lineHeight: 21, color: Colors.gray500 },
  board: { flexDirection: 'row', flexWrap: 'wrap', gap: CELL_GAP, marginTop: 4 },
  cell: { height: 44, borderRadius: 12, backgroundColor: Colors.gray50, alignItems: 'center', justifyContent: 'center' },
  cellUnmeasured: { width: 36, opacity: 0 },
  cellOn: { backgroundColor: Colors.tinted },
  cellBlocked: { backgroundColor: 'transparent' },
  cellText: { fontFamily: Fonts.geistMedium, fontVariant: ['tabular-nums'], fontSize: 15, color: Colors.black },
  cellWideText: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.black },
  cellTextOn: { color: Colors.action, fontFamily: Fonts.wantedSemiBold },
  cellTextBlocked: { color: Colors.gray300, textDecorationLine: 'line-through' },
  hint: { marginTop: 10, fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 19, color: Colors.gray500 },
  done: { minHeight: 52, marginTop: 20, marginBottom: 4, borderRadius: 14, backgroundColor: Colors.action, alignItems: 'center', justifyContent: 'center' },
  doneText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
});
