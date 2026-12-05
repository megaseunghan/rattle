/**
 * 내 근무 탭 위 카드에서 여는 확인 시트(결원·대타 시안 E3·E5).
 * E3: '○○ 님 대신 근무할까요?' [닫기][수락하기]. E5: 지금 → 고친 뒤, 그 달 급여 차이, 남긴 이유, [동의하지 않아요][확인했어요].
 * 금액·분은 서버 값만 보인다. 모르는 값(null)은 0으로 만들지 않고 그 줄을 감춘다.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { NumericText } from '../../ui/NumericText';
import { WorkSheet } from '../WorkSheet';
import { shortDateText } from '../../../work/dates';
import { durationText, won } from '../../../work/payEstimate';
import { shiftTimeText } from '../../../work/schedule';
import type { PayReductionRequestV2 } from '../../../types/payrollAbsence';
import type { OpenShiftCoverRequest } from '../../../../types';

/** '1월 16일(토) 11:00–17:00' */
export function coverWhen(request: Pick<OpenShiftCoverRequest, 'work_date' | 'start_time' | 'end_time'>): string {
  const time = shiftTimeText(request.start_time, request.end_time);
  return `${shortDateText(request.work_date)}${time ? ` ${time}` : ''}`;
}

/** 정정이 걸린 달 숫자(근무일 기준) */
export function reductionMonth(request: Pick<PayReductionRequestV2, 'work_date'>): number {
  return Number(request.work_date.slice(5, 7));
}

/** 그 달 급여 차이(고친 뒤 − 지금). 둘 중 하나라도 모르면 null — 0원으로 보이지 않게 한다 */
export function reductionDiff(request: Pick<PayReductionRequestV2, 'before_gross' | 'after_gross'>): number | null {
  if (request.before_gross == null || request.after_gross == null) return null;
  return request.after_gross - request.before_gross;
}

/** '−10,320원' / '+1,000원' / '0원' */
export function signedWon(value: number): string {
  if (value === 0) return won(0);
  return `${value < 0 ? '−' : '+'}${won(Math.abs(value))}`;
}

interface ButtonsProps { left: string; right: string; saving: boolean; rightDisabled?: boolean; onLeft: () => void; onRight: () => void }

function Buttons({ left, right, saving, rightDisabled, onLeft, onRight }: ButtonsProps) {
  const off = saving || !!rightDisabled;
  return <View style={s.buttons}>
    <Pressable accessibilityRole="button" disabled={saving} onPress={onLeft} style={({ pressed }) => [s.button, pressed && s.pressed]}><Text style={s.buttonText}>{left}</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={off} accessibilityState={{ disabled: off, busy: saving }} onPress={onRight}
      style={({ pressed }) => [s.button, s.primary, (pressed || off) && s.pressed]}>
      <Text style={[s.buttonText, s.primaryText]}>{right}</Text>
    </Pressable>
  </View>;
}

export interface CoverAcceptSheetProps {
  request: OpenShiftCoverRequest | null;
  saving: boolean;
  /** 고른 요청이 아직 열려 있는지. 다른 분이 먼저 수락했거나 취소됐으면 false */
  stillOpen: boolean;
  message: string | null;
  onAccept: () => void;
  onClose: () => void;
}

/** 수락하려던 요청이 그사이 닫혔을 때(버튼을 막은 이유) */
export const COVER_CLOSED_TEXT = '이미 다른 분이 수락했거나 취소된 요청이에요.';

export function CoverAcceptSheet({ request, saving, stillOpen, message, onAccept, onClose }: CoverAcceptSheetProps) {
  const name = request?.requester_name || '동료';
  return <WorkSheet visible={!!request} title={request ? `${coverWhen(request)}\n${name} 님 대신 근무할까요?` : ''} onClose={() => { if (!saving) onClose(); }}>
    {request && <View>
      <Text style={s.body}>수락하면 내 근무표에 이 날이 더해지고, {name} 님과 사장님·점장님에게 알려요.</Text>
      {!!message && <Text style={s.error} accessibilityLiveRegion="polite">{message}</Text>}
      {!message && !stillOpen && <Text style={s.closed} accessibilityLiveRegion="polite">{COVER_CLOSED_TEXT}</Text>}
      <Buttons left="닫기" right="수락하기" saving={saving} rightDisabled={!stillOpen} onLeft={onClose} onRight={onAccept} />
    </View>}
  </WorkSheet>;
}

export interface PayReductionSheetProps {
  request: PayReductionRequestV2 | null;
  saving: boolean;
  /** 아직 답할 수 있는지(대기 중인지) */
  stillPending: boolean;
  message: string | null;
  onRespond: (agree: boolean) => void;
  onClose: () => void;
}

export function PayReductionSheet({ request, saving, stillPending, message, onRespond, onClose }: PayReductionSheetProps) {
  return <WorkSheet visible={!!request} title={request ? `${shortDateText(request.work_date)} 근무시간을\n고치려고 해요` : ''} onClose={() => { if (!saving) onClose(); }}>
    {request && <ReductionBody request={request} />}
    {request && <View>
      <Text style={s.body}>확인하면 {reductionMonth(request)}월 급여에 반영돼요. 내용이 다르면 동의하지 않아도 돼요.</Text>
      {!!message && <Text style={s.error} accessibilityLiveRegion="polite">{message}</Text>}
      <View style={s.buttons}>
        <Pressable accessibilityRole="button" disabled={saving || !stillPending} accessibilityState={{ disabled: saving || !stillPending }} onPress={() => onRespond(false)}
          style={({ pressed }) => [s.button, (pressed || !stillPending) && s.pressed]}><Text style={s.buttonText}>동의하지 않아요</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={saving || !stillPending} accessibilityState={{ disabled: saving || !stillPending, busy: saving }} onPress={() => onRespond(true)}
          style={({ pressed }) => [s.button, s.primary, (pressed || saving || !stillPending) && s.pressed]}><Text style={[s.buttonText, s.primaryText]}>확인했어요</Text></Pressable>
      </View>
    </View>}
  </WorkSheet>;
}

function ReductionBody({ request }: { request: PayReductionRequestV2 }) {
  const diff = reductionDiff(request);
  const hasMinutes = request.before_minutes != null && request.after_minutes != null;
  return <View>
    {(hasMinutes || diff != null) && <View style={s.compare}>
      {hasMinutes && <>
        <View style={s.cmpItem}><Text style={s.cmpLabel}>지금</Text><NumericText style={s.cmpValue}>{durationText(request.before_minutes!)}</NumericText></View>
        <AppIcon name="arrow-forward" size={18} color={Colors.gray400} accessible={false} />
        <View style={s.cmpItem}><Text style={s.cmpLabel}>고친 뒤</Text><NumericText style={s.cmpValue}>{durationText(request.after_minutes!)}</NumericText></View>
      </>}
      {diff != null && <View style={s.cmpItem}>
        <Text style={s.cmpLabel}>{reductionMonth(request)}월 급여</Text>
        <NumericText style={s.cmpValue}>{signedWon(diff)}</NumericText>
      </View>}
    </View>}
    {!!request.reason && <View style={s.row}>
      <Text style={s.label}>남긴 이유</Text>
      <Text style={s.reason}>{request.reason}</Text>
    </View>}
  </View>;
}

const s = StyleSheet.create({
  body: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, lineHeight: 23, color: Colors.gray600, marginTop: 12 },
  compare: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: Radius.xl, backgroundColor: Colors.gray50 },
  cmpItem: { flex: 1, gap: 4 },
  cmpLabel: { fontFamily: Fonts.wantedRegular, fontSize: Type.sm, color: Colors.gray500 },
  cmpValue: { fontSize: Type.lg, fontWeight: '700', color: Colors.black },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.homeBorder, marginTop: 8 },
  label: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray600 },
  reason: { flex: 1, textAlign: 'right', fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 20 },
  button: { flex: 1, minHeight: 52, borderRadius: Radius.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100 },
  primary: { backgroundColor: Colors.action },
  pressed: { opacity: 0.7 },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primaryText: { color: Colors.white },
  error: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, lineHeight: 21, color: Colors.danger, marginTop: 12 },
  closed: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, lineHeight: 21, color: Colors.gray600, marginTop: 12 },
});
