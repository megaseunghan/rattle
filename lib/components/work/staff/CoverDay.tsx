/**
 * 내 근무 하루 시트의 대타 구하기(결원·대타 시안 E1·E2, docs/intent/결원-대타-주휴-인건비.md 「대타」).
 * 아직 시작 전인 내 근무일에만 [닫기][대타 구하기]. 이미 구하는 중이면 '대타를 구하는 중이에요' + [요청 취소].
 * 확인은 같은 시트 안에서 바뀐다(iOS 시트 겹침을 피한다). 입력 칸은 없다. 저장·알림은 useShiftCover가 한다.
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Radius, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { getErrorMessage } from '../../../utils/error';
import { shortDateText } from '../../../work/dates';
import type { MonthCell } from '../../../work/monthCalendar';
import type { DayRecord } from '../../../work/records';
import { plannedText } from '../../../work/schedule';
import type { AbsenceSaveResult } from '../../../types/payrollAbsence';
import type { MyShiftCoverRequest } from '../../../../types';

export interface DayCoverProps {
  /** 대타 상태 조회. 불러오는 중·실패면 이미 낸 요청을 모르므로 새 요청을 막는다 */
  status: 'ready' | 'loading' | 'error';
  requests: readonly MyShiftCoverRequest[];
  saving: boolean;
  request: (workDate: string) => Promise<AbsenceSaveResult<string>>;
  cancel: (requestId: string) => Promise<unknown>;
  onRetry: () => void;
}

const REQUEST_FAILED = '대타를 구하지 못했어요. 잠시 후 다시 해 주세요.';
const CANCEL_FAILED = '요청을 취소하지 못했어요. 잠시 후 다시 해 주세요.';

/** 아직 시작 전인 내 근무일(오늘이면 근무표 시작 전이고 출퇴근 기록이 없을 때)만 대타를 구할 수 있다. */
export function canRequestCover(cell: MonthCell, record: DayRecord | null, nowMs: number): boolean {
  if (cell.kind !== 'planned' || !cell.planned) return false;
  if (record?.clockIn || record?.clockOut) return false;
  const start = Date.parse(`${cell.date}T${cell.planned.start}:00+09:00`);
  return Number.isFinite(start) && start > nowMs;
}

/** 확인 시트 제목: '1월 16일(토) 11:00–17:00\n대타를 구할까요?' */
export function coverConfirmTitle(cell: MonthCell): string {
  return `${shortDateText(cell.date)}${cell.planned ? ` ${plannedText(cell.planned)}` : ''}\n대타를 구할까요?`;
}

export interface CoverDayFlow {
  confirming: boolean;
  /** 이 날 열려 있는 내 대타 요청 id(방금 보낸 것 포함, 방금 취소한 것 제외) */
  openId: string | null;
  message: string | null;
  notice: string | null;
  open: () => void;
  back: () => void;
  submit: () => Promise<void>;
  cancelOpen: () => Promise<void>;
}

export function useCoverDayFlow(cell: MonthCell | null, cover: DayCoverProps | undefined): CoverDayFlow {
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** 새로고침이 실패해도 방금 보낸 요청을 '구하는 중'으로 보이고 취소할 수 있게 id를 기억한다 */
  const [sent, setSent] = useState<{ date: string; id: string } | null>(null);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const busy = useRef(false);
  const date = cell?.date ?? null;
  useEffect(() => { setConfirming(false); setMessage(null); setNotice(null); }, [date]);
  const serverOpen = cover?.requests.find(row => row.work_date === date && row.status === 'open')?.id ?? null;
  const localOpen = sent && sent.date === date ? sent.id : null;
  const openId = [serverOpen, localOpen].find(id => !!id && id !== cancelled) ?? null;

  async function guarded(work: () => Promise<void>, failed: string) {
    if (!cover || busy.current || cover.saving) return;
    busy.current = true; setMessage(null); setNotice(null);
    try { await work(); }
    catch (error) { setMessage(getErrorMessage(error, failed)); cover.onRetry(); }
    finally { busy.current = false; }
  }
  return {
    confirming, openId, message, notice,
    open: () => { setMessage(null); setNotice(null); setConfirming(true); },
    back: () => { if (!busy.current) { setMessage(null); setConfirming(false); } },
    submit: () => guarded(async () => {
      if (!cover || !date) return;
      const result = await cover.request(date);
      setSent({ date, id: result.data }); setConfirming(false); setNotice('동료에게 알렸어요');
    }, REQUEST_FAILED),
    cancelOpen: () => guarded(async () => {
      if (!cover || !openId) return;
      await cover.cancel(openId);
      setCancelled(openId); setNotice('대타 요청을 취소했어요');
    }, CANCEL_FAILED),
  };
}

interface RowProps {
  cell: MonthCell;
  record: DayRecord | null;
  nowMs: number;
  cover: DayCoverProps | undefined;
  flow: CoverDayFlow;
  previewing: boolean;
  onClose: () => void;
}

/** 하루 시트 안 대타 줄: 대타 짝 안내, 구하는 중 + 요청 취소, 또는 [닫기][대타 구하기]. */
export function CoverDayRow({ cell, record, nowMs, cover, flow, previewing, onClose }: RowProps) {
  const counterpart = cell.cover?.counterpart;
  const pair = cell.cover?.side === 'out'
    ? counterpart ? `${counterpart} 님이 대신 근무해요` : '동료가 대신 근무해요'
    : cell.cover?.side === 'in' ? `${cell.coverShift ? `${plannedText(cell.coverShift)} · ` : ''}${counterpart ? `${counterpart} 님 대신 근무해요` : '동료 대신 근무해요'}` : null;
  const canRequest = !!cover && canRequestCover(cell, record, nowMs);
  return <View>
    {pair && <View style={s.row}><Text style={s.label}>대타</Text><Text style={s.value}>{pair}</Text></View>}
    {canRequest && cover.status === 'error' && <View style={s.inline}>
      <Text style={s.note}>대타 요청을 불러오지 못했어요</Text>
      <Pressable accessibilityRole="button" onPress={cover.onRetry} style={s.action}><Text style={s.link}>다시 불러오기</Text></Pressable>
    </View>}
    {canRequest && cover.status === 'ready' && (flow.openId
      ? <View style={s.row}>
        <Text style={[s.value, s.pending]}>대타를 구하는 중이에요</Text>
        {!previewing && <Pressable accessibilityRole="button" disabled={cover.saving} onPress={() => { void flow.cancelOpen(); }} style={s.action}>
          <Text style={[s.link, cover.saving && s.disabled]}>요청 취소</Text>
        </Pressable>}
      </View>
      : !previewing && <View style={s.buttons}>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [s.button, pressed && s.pressed]}><Text style={s.buttonText}>닫기</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={cover.saving} onPress={flow.open} style={({ pressed }) => [s.button, pressed && s.pressed]}>
          <Text style={s.buttonText}>대타 구하기</Text>
        </Pressable>
      </View>)}
    {!!flow.message && <Text style={s.error} accessibilityLiveRegion="polite">{flow.message}</Text>}
    {!!flow.notice && <Text style={s.sent} accessibilityLiveRegion="polite">{flow.notice}</Text>}
  </View>;
}

/** E2 확인: 설명 + 회색 안내 + [닫기][대타 구하기]. 입력 칸 없음. */
export function CoverConfirmBody({ flow, saving }: { flow: CoverDayFlow; saving: boolean }) {
  return <View>
    <Text style={s.body}>같은 매장 동료에게 알림을 보내요. 동료가 수락하면 이 날은 쉬는 날이 돼요.</Text>
    <View style={s.notice}>
      <AppIcon name="information-circle-outline" size={18} color={Colors.gray500} accessible={false} />
      <Text style={s.noticeText}>수락한 사람이 없으면 그대로 내 근무예요.</Text>
    </View>
    {!!flow.message && <Text style={s.error} accessibilityLiveRegion="polite">{flow.message}</Text>}
    <View style={s.buttons}>
      <Pressable accessibilityRole="button" disabled={saving} onPress={flow.back} style={({ pressed }) => [s.button, pressed && s.pressed]}><Text style={s.buttonText}>닫기</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={saving} accessibilityState={{ disabled: saving, busy: saving }} onPress={() => { void flow.submit(); }}
        style={({ pressed }) => [s.button, s.primary, (pressed || saving) && s.pressed]}>
        <Text style={[s.buttonText, s.primaryText]}>대타 구하기</Text>
      </Pressable>
    </View>
  </View>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.homeBorder },
  label: { width: 52, fontFamily: Fonts.wantedRegular, fontSize: Type.md, color: Colors.gray600 },
  value: { flex: 1, fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  pending: { color: Colors.action },
  inline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  link: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.action },
  disabled: { color: Colors.gray400 },
  note: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500 },
  body: { fontFamily: Fonts.wantedRegular, fontSize: Type.md, lineHeight: 23, color: Colors.gray600 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, padding: 14, borderRadius: Radius.md, backgroundColor: Colors.gray50 },
  noticeText: { flex: 1, fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 20, color: Colors.gray600 },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 20 },
  button: { flex: 1, minHeight: 52, borderRadius: Radius.xl, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.gray100 },
  primary: { backgroundColor: Colors.action },
  pressed: { opacity: 0.7 },
  buttonText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.gray700 },
  primaryText: { color: Colors.white },
  error: { fontFamily: Fonts.wantedMedium, fontSize: Type.base, lineHeight: 21, color: Colors.danger, marginTop: 12 },
  sent: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.base, color: Colors.action, textAlign: 'center', marginTop: 14 },
});
