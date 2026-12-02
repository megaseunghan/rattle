/**
 * 하루 시트(S06 v2 매입·비용): 제목 '11월 29일(일) · 오늘', 그날 합계(예정만 있으면 '나갈 예정'), 그날 줄, 아래 '매입 추가하기'/'비용 추가하기'.
 * 아직 오지 않은 날은 추가 대신 안내 글. 추가는 이 시트(날짜 누르기)에서만 시작한다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { formatDayLabel, formatWon } from '../../calendar/monthGrid';
import { NumericText } from '../ui/NumericText';
import { TitledSheet } from '../ui/TitledSheet';
import { LedgerRow, type LedgerRowItem } from './LedgerRow';

export interface LedgerDaySheetProps {
  /** 연 날짜. null이면 닫힘 */
  date: string | null;
  today: string;
  rows: readonly LedgerRowItem[];
  /** 그날 합계. rows가 모두 예정이면 scheduledOnly */
  total: number;
  scheduledOnly: boolean;
  /** '매입' 또는 '비용' */
  what: string;
  /** 추가 버튼을 막는 이유(예: 불러오는 중). 있으면 버튼 대신 이 글 */
  blockedReason?: string | null;
  onAdd: (date: string) => void;
  onClose: () => void;
  /** 시트가 완전히 닫힌 뒤. 시트에서 다른 시트(비용 적기)를 열 때 쓴다. */
  onDismiss?: () => void;
}

export function LedgerDaySheet({ date, today, rows, total, scheduledOnly, what, blockedReason, onAdd, onClose, onDismiss }: LedgerDaySheetProps) {
  const isToday = date === today;
  const future = !!date && date > today;
  const title = date ? `${formatDayLabel(date)}${isToday ? ' · 오늘' : ''}` : '';
  return <TitledSheet visible={!!date} title={title} onClose={onClose} onDismiss={onDismiss}>
    <View style={s.body} testID="ledger-day-sheet">
      {rows.length > 0 && <Text style={s.sum}>
        {scheduledOnly ? '나갈 예정' : '합계'} <NumericText style={s.sumValue}>{formatWon(total)}</NumericText>
      </Text>}
      {rows.length > 0
        ? rows.map((row, index) => <LedgerRow key={row.key} item={row} divider={index > 0} />)
        : <Text style={s.empty}>이 날 적은 {what}이 없어요.</Text>}
      {future ? <Text style={s.hint}>아직 오지 않은 날이라 지금은 추가할 수 없어요.</Text>
        : blockedReason ? <Text style={s.hint}>{blockedReason}</Text>
        : date && <Pressable onPress={() => onAdd(date)} accessibilityRole="button" style={({ pressed }) => [s.button, pressed && s.pressed]}>
          <Text style={s.buttonText}>{what} 추가하기</Text>
        </Pressable>}
    </View>
  </TitledSheet>;
}

const s = StyleSheet.create({
  body: { paddingBottom: 4 },
  sum: { fontFamily: Fonts.wantedMedium, fontSize: 14, color: Colors.gray500, marginBottom: 4 },
  sumValue: { fontSize: 15, fontWeight: '600', color: Colors.black },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: 15, lineHeight: 22, color: Colors.gray500, paddingVertical: 12 },
  hint: { fontFamily: Fonts.wantedRegular, fontSize: 13, lineHeight: 20, color: Colors.gray500, marginTop: 12 },
  button: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 16, backgroundColor: Colors.action },
  pressed: { opacity: 0.85 },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
});
