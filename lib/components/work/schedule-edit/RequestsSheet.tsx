/** 근무표 편집 신청 시트(SCHED A안): 처리 전 스케줄 변경 신청을 이어서 비교·승인·반려한다. */
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Colors } from '../../../../constants/colors';
import { Fonts } from '../../../../constants/fonts';
import { Type } from '../../../../constants/designTokens';
import { WorkSheet } from '../WorkSheet';
import { EMPTY_WEEK, type WeekMap } from '../../../work/scheduleEdit';
import type { EditPerson, PendingRequest, ReviewState } from '../../../hooks/useScheduleEdit';
import { RequestReview, reviewMessage } from './RequestReview';

interface Props {
  visible: boolean;
  requests: readonly PendingRequest[];
  people: readonly EditPerson[];
  base: WeekMap;
  draft: WeekMap;
  review: ReviewState;
  locked: boolean;
  onReview: (request: PendingRequest, approve: boolean, note: string) => void;
  onClose: () => void;
}

export function RequestsSheet({ visible, requests, people, base, draft, review, locked, onReview, onClose }: Props) {
  // 처리해서 목록에서 빠진 신청의 결과 문구를 남긴다.
  const [last, setLast] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => { if (!visible) setLast(null); }, [visible]);
  useEffect(() => {
    const row = review && requests.find(item => item.id === review.id);
    if (row) setLast({ id: row.id, name: row.employee_name });
  }, [review, requests]);
  const gone = last && review?.id === last.id && !requests.some(item => item.id === last.id) ? reviewMessage(review, last.name) : null;
  return <WorkSheet visible={visible} title={`스케줄 변경 신청${requests.length ? ` ${requests.length}건` : ''}`} onClose={onClose}>
    {requests.length > 0 && <Text style={s.sub}>승인하면 신청한 시간이 바로 근무표에 들어가요.</Text>}
    {!!gone && <Text accessibilityLiveRegion="polite" style={s.result}>{gone}</Text>}
    {!requests.length && <Text style={s.empty}>확인할 신청을 다 처리했어요</Text>}
    {requests.map((request, index) => {
      const person = people.find(item => item.employeeId === request.employee_id);
      return <View key={request.id} style={index > 0 && s.divider}>
        <RequestReview request={request} roleLabel={person?.roleLabel}
          base={base[request.employee_id] ?? EMPTY_WEEK} draft={draft[request.employee_id] ?? EMPTY_WEEK}
          review={review} locked={locked} onReview={(approve, note) => onReview(request, approve, note)} />
      </View>;
    })}
  </WorkSheet>;
}

const s = StyleSheet.create({
  sub: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, lineHeight: 21, color: Colors.gray500, marginBottom: 2 },
  empty: { fontFamily: Fonts.wantedRegular, fontSize: Type.base, color: Colors.gray500, textAlign: 'center', paddingVertical: 24 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.hairline },
  result: { fontFamily: Fonts.wantedMedium, fontSize: Type.sm, color: Colors.action, marginTop: 4 },
});
