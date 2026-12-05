/**
 * 확정 시안 O9 — 정산을 마친 달 급여가 줄어드는 정정의 확인 요청 화면(정정 시트 안).
 * 제목 '○○ 님이 확인하면 반영돼요' → 설명 → 비교 상자(날짜·근무 전후, 급여 차이) → 안내 → [닫기][확인 요청 보내기].
 * 보내면 '확인 요청을 보냈어요'로 끝난다. 금액·분을 모르면 그 줄을 감춘다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { NumericText } from '../../ui/NumericText';
import { changeLine, grossChangeText, type ChangeAmounts } from './payReductionText';

export interface PayReductionConfirmProps {
  name: string;
  workDate: string | null;
  amounts: ChangeAmounts;
  /** 'sending' 보내는 중 · 'sent' 보냄 · 'applied' 확인 없이 바로 반영됨 · 'failed' 보내지 못함 · 'unknown' 결과 모름 */
  status: ConfirmStatus;
  onClose: () => void;
  onSend: () => void;
}

/** 시트 제목(시안 O9): '이도윤 님이 확인하면 반영돼요' */
export const confirmTitle = (name: string) => `${name} 님이 확인하면 반영돼요`;

export type ConfirmStatus = '' | 'sending' | 'sent' | 'applied' | 'failed' | 'unknown';

const STATUS_TEXT = {
  sent: '확인 요청을 보냈어요',
  applied: '승인했어요. 기록이 바뀌었어요',
  failed: '확인 요청을 보내지 못했어요. 이미 처리된 요청일 수 있어요',
  unknown: '보냈는지 확인하지 못했어요. 시트를 닫았다가 다시 열어 확인해 주세요',
} as const;

export function PayReductionConfirm({ name, workDate, amounts, status, onClose, onSend }: PayReductionConfirmProps) {
  const line = changeLine(workDate, amounts);
  const gross = grossChangeText(amounts);
  const done = status === 'sent' || status === 'applied' || status === 'unknown';
  return <View style={s.root}>
    <Text style={s.body}>정산을 마친 달 급여가 줄어드는 정정이에요. {name} 님에게 확인을 요청할게요.</Text>
    {(line || gross) && <View style={s.box}>
      {!!line && <Text style={s.boxLine}>{line}</Text>}
      {!!gross && <NumericText style={s.boxStrong}>{gross}</NumericText>}
    </View>}
    <Text style={s.note}>확인 전까지 그 달 급여는 그대로예요.</Text>
    {status !== '' && status !== 'sending' && <Text accessibilityLiveRegion="polite" style={[s.result, status === 'failed' && s.bad]}>{STATUS_TEXT[status]}</Text>}
    <View style={s.buttons}>
      <Pressable accessibilityRole="button" disabled={status === 'sending'} onPress={onClose} style={({ pressed }) => [s.button, s.secondary, pressed && s.pressed]}>
        <Text style={s.secondaryText}>닫기</Text>
      </Pressable>
      {!done && <Pressable accessibilityRole="button" accessibilityState={{ disabled: status === 'sending' }} disabled={status === 'sending'} onPress={onSend}
        style={({ pressed }) => [s.button, s.primary, status === 'sending' && s.off, pressed && s.pressed]}>
        <Text style={s.primaryText}>{status === 'sending' ? '보내고 있어요' : '확인 요청 보내기'}</Text>
      </Pressable>}
    </View>
  </View>;
}

const s = StyleSheet.create({
  root: { gap: 10, paddingBottom: 4 },
  body: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray600 },
  box: { backgroundColor: Colors.chipBg, borderRadius: Radius.xl, padding: 16, gap: 6, marginTop: 4 },
  boxLine: { fontFamily: Fonts.wantedMedium, fontSize: Type.md, lineHeight: 22, color: Colors.gray700 },
  boxStrong: { fontFamily: Fonts.geistSemiBold, fontSize: Type.lg, color: Colors.black },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, lineHeight: 20, color: Colors.gray500 },
  result: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.action },
  bad: { color: Colors.danger },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 8 },
  button: { flex: 1, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: Colors.gray100 },
  secondaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primary: { backgroundColor: Colors.action },
  primaryText: { fontFamily: Fonts.wantedSemiBold, fontSize: 16, color: Colors.white },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
});
