/**
 * 내 근무 탭 맨 위 안내 카드(결원·대타 시안 E3·E4·E5). 해당할 때만 나타났다 사라진다.
 * E3 동료의 대타 요청(여러 건이면 차례로 쌓임) → [내가 할게요] → 수락 확인 시트.
 * E4 내가 낸 요청이 수락됨 → '○○ 님이 대타를 수락했어요'. 한 번 본 뒤(탭을 떠났다 오면) 이 앱 실행 동안 다시 보이지 않는다.
 * E5 급여가 줄어드는 정정 확인(본인·대기 중만) → [확인하기] → 확인 시트.
 * 조회가 실패하면 카드 자리를 조용히 접는다(내 근무 탭의 다른 부분을 막지 않는다). 역할 미리보기에서는 누르는 버튼을 감춘다.
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { CardStyle, Type } from '../../../../constants/designTokens';
import { AppIcon } from '../../../icons/AppIcon';
import { getErrorMessage } from '../../../utils/error';
import { shortDateText } from '../../../work/dates';
import type { AbsenceSaveResult, PayReductionOutcome, PayReductionRequestV2 } from '../../../types/payrollAbsence';
import type { MyShiftCoverRequest, OpenShiftCoverRequest, ShiftCoverAcceptResult, ShiftCoverState } from '../../../../types';
import { CoverAcceptSheet, coverWhen, PayReductionSheet, reductionMonth } from './StaffNoticeSheets';

export interface StaffCoverSource {
  state: ShiftCoverState | null;
  error: unknown;
  saving: boolean;
  accept: (requestId: string) => Promise<AbsenceSaveResult<ShiftCoverAcceptResult>>;
  refetch: () => unknown;
}

export interface StaffReductionSource {
  requests: readonly PayReductionRequestV2[] | null;
  error: unknown;
  saving: boolean;
  respond: (id: string, agree: boolean) => Promise<AbsenceSaveResult<PayReductionOutcome>>;
  refetch: () => unknown;
}

export interface StaffNoticesProps {
  cover: StaffCoverSource;
  reductions: StaffReductionSource;
  previewing: boolean;
  active: boolean;
}

/** 이 앱 실행 동안 이미 본 '대타를 수락했어요' 카드(요청 id). 금액·개인정보가 없어 메모리에만 둔다. */
const seenAccepted = new Set<string>();
export function resetSeenCoverNotices(): void { seenAccepted.clear(); }

/** 아직 보지 않은 수락된 내 요청 */
export function acceptedNotices(mine: readonly MyShiftCoverRequest[]): MyShiftCoverRequest[] {
  return mine.filter(row => row.status === 'accepted' && !seenAccepted.has(row.id));
}

/** 본인에게 온, 아직 답하지 않은 정정 확인 */
export function myPendingReductions(requests: readonly PayReductionRequestV2[]): PayReductionRequestV2[] {
  return requests.filter(row => row.is_mine && row.status === 'pending');
}

interface CardProps { icon: 'repeat-outline' | 'checkmark-circle-outline' | 'information-circle-outline'; title: string; sub: string; action?: string; onPress?: () => void }

function NoticeCard({ icon, title, sub, action, onPress }: CardProps) {
  return <View style={s.card} accessible={!action} accessibilityLabel={!action ? `${title}, ${sub}` : undefined}>
    <AppIcon name={icon} size={20} color={Colors.gray600} accessible={false} />
    <View style={s.text}>
      <Text style={s.title}>{title}</Text>
      <Text style={s.sub}>{sub}</Text>
    </View>
    {!!action && !!onPress && <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${sub}, ${action}`} onPress={onPress}
      style={({ pressed }) => [s.action, pressed && s.pressed]}>
      <Text style={s.actionText}>{action}</Text>
    </Pressable>}
  </View>;
}

export function StaffNotices({ cover, reductions, previewing, active }: StaffNoticesProps) {
  const [coverPick, setCoverPick] = useState<OpenShiftCoverRequest | null>(null);
  const [reductionPick, setReductionPick] = useState<PayReductionRequestV2 | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const busy = useRef(false);
  // 조회가 실패하면 '대타 없음'처럼 꾸미지 않고 카드 자리를 접는다(값을 모르므로 아무것도 그리지 않는다).
  const open = !cover.error ? cover.state?.open_for_me ?? [] : [];
  const accepted = !cover.error ? acceptedNotices(cover.state?.mine ?? []) : [];
  const pendingReductions = !reductions.error ? myPendingReductions(reductions.requests ?? []) : [];
  const shown = useRef<string[]>([]);
  const acceptedIds = accepted.map(row => row.id).join(',');
  useEffect(() => { if (active && acceptedIds) shown.current = acceptedIds.split(','); }, [active, acceptedIds]);
  useEffect(() => {
    // 탭을 떠나면 본 것으로 친다(다음에 돌아오면 사라진다).
    if (!active) shown.current.forEach(id => seenAccepted.add(id));
  }, [active]);
  useEffect(() => () => { shown.current.forEach(id => seenAccepted.add(id)); }, []);

  async function settle(work: () => Promise<unknown>, failed: string, refetch: () => unknown, done: () => void) {
    if (busy.current) return;
    busy.current = true; setMessage(null);
    try { await work(); done(); }
    catch (error) { setMessage(getErrorMessage(error, failed)); void refetch(); }
    finally { busy.current = false; }
  }
  const closeAll = () => { setCoverPick(null); setReductionPick(null); setMessage(null); };
  const accept = () => {
    if (!coverPick || cover.saving) return;
    void settle(() => cover.accept(coverPick.id), '수락하지 못했어요. 잠시 후 다시 해 주세요.', cover.refetch, closeAll);
  };
  const respond = (agree: boolean) => {
    if (!reductionPick || reductions.saving) return;
    void settle(() => reductions.respond(reductionPick.id, agree), '답을 보내지 못했어요. 잠시 후 다시 해 주세요.', reductions.refetch, closeAll);
  };
  const stillOpen = !!coverPick && open.some(row => row.id === coverPick.id);
  const stillPending = !!reductionPick && pendingReductions.some(row => row.id === reductionPick.id);
  if (!open.length && !accepted.length && !pendingReductions.length && !coverPick && !reductionPick) return null;
  return <View style={s.stack}>
    {pendingReductions.map(row => <NoticeCard key={`r:${row.id}`} icon="information-circle-outline" title={`${reductionMonth(row)}월 급여 정정을 확인해 주세요`}
      sub={`${shortDateText(row.work_date)} 근무시간`} action={previewing ? undefined : '확인하기'} onPress={() => { setMessage(null); setReductionPick(row); }} />)}
    {open.map(row => <NoticeCard key={`o:${row.id}`} icon="repeat-outline" title={`${row.requester_name || '동료'} 님이 대타를 구해요`}
      sub={coverWhen(row)} action={previewing ? undefined : '내가 할게요'} onPress={() => { setMessage(null); setCoverPick(row); }} />)}
    {accepted.map(row => <NoticeCard key={`a:${row.id}`} icon="checkmark-circle-outline" title={`${row.accepted_by_name || '동료'} 님이 대타를 수락했어요`}
      sub={`${shortDateText(row.work_date)}은 쉬는 날이 됐어요.`} />)}
    <CoverAcceptSheet request={coverPick} saving={cover.saving} stillOpen={stillOpen} message={coverPick ? message : null} onAccept={accept} onClose={closeAll} />
    <PayReductionSheet request={reductionPick} saving={reductions.saving} stillPending={stillPending} message={reductionPick ? message : null} onRespond={respond} onClose={closeAll} />
  </View>;
}

const s = StyleSheet.create({
  stack: { gap: 14 },
  card: { ...CardStyle, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingLeft: 18, paddingRight: 8 },
  text: { flex: 1, gap: 3 },
  title: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.black },
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray600 },
  action: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 10 },
  actionText: { fontFamily: Fonts.wantedSemiBold, fontSize: Type.md, color: Colors.action },
  pressed: { opacity: 0.6 },
});
