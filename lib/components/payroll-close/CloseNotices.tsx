/* design-system: S22 급여 마감 3단계 회색 안내(시안 O4 5인 이상 확인 안내 · O5 상시 근로자 알림). 값이 있을 때만, 금액 없이. */
import { StyleSheet, View } from 'react-native';
import type { PayrollCloseNotices } from '../../../types';
import { weekRangeLabel } from '../../payroll/weeklyRest';
import { NoteBox, type NoteItem } from './parts';

type FiveOrMore = NonNullable<PayrollCloseNotices['five_or_more']>;
type Headcount = NonNullable<PayrollCloseNotices['headcount']>;

/** '5.4' · '14' — 한 자리까지. */
export function averageText(value: number): string {
  return (Math.round(value * 10) / 10).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
}

/** 5인 이상 안내의 줄(건수가 0인 줄은 뺀다). 줄이 없으면 빈 목록. */
export function fiveOrMoreItems(value: FiveOrMore): NoteItem[] {
  const items: NoteItem[] = [];
  const { holiday_scheduled: holiday, over_promised_weeks: over, long_or_night_days: long } = value;
  if (holiday?.count > 0) {
    const names = (holiday.names ?? []).join('·');
    items.push({ key: 'holiday', text: `공휴일이 근무하는 날이었던 직원 ${holiday.count}명`, sub: names ? `${names} · 유급휴일` : '유급휴일' });
  }
  if (over?.count > 0) {
    const where = (over.items ?? []).map(i => `${i.name} ${weekRangeLabel(i.week_start, i.week_end)}`).join(', ');
    items.push({ key: 'over', text: `약속한 주 근무시간보다 더 일한 주 ${over.count}번`, sub: where ? `${where} · 가산수당` : '가산수당' });
  }
  if (long?.count > 0) items.push({ key: 'long', text: `하루 8시간 넘게 또는 밤 10시 뒤에 일한 날 ${long.count}일`, sub: '가산수당' });
  return items;
}

export function FiveOrMoreNotice({ value, style }: { value: PayrollCloseNotices['five_or_more']; style?: object }) {
  if (!value) return null;
  const items = fiveOrMoreItems(value);
  if (items.length === 0) return null;
  return <NoteBox style={style} title="5인 이상 매장이라 따로 확인할 것이 있어요"
    body="앱이 계산하지 않는 수당이에요. 해당하면 노무사와 확인해 주세요." items={items} />;
}

const SETTING_TEXT: Record<string, string> = {
  under_five: '매장 설정은 ‘5인 미만’이에요. 맞는지 확인해 주세요.',
  unknown: '매장 설정은 ‘잘 모르겠어요’예요. 맞는지 확인해 주세요.',
  five_or_more: '매장 설정은 ‘5인 이상’이에요. 맞는지 확인해 주세요.',
};

function ownerTotalItem(value: Headcount): NoteItem | null {
  if (value.owner_total_avg == null || value.owner_store_count == null) return null;
  return { key: 'total', text: `사장님 매장 ${value.owner_store_count}곳을 합치면 하루 평균 ${averageText(value.owner_total_avg)}명이에요`,
    sub: '합쳐서 볼 수도 있어요. 노무사와 확인해 주세요.' };
}

/** 상시 근로자 알림. 매장 평균이 있으면 숫자 + 설정, 합산만 있으면 합산 줄만. 매장 합산은 사장님에게만. */
export function HeadcountNotice({ value, isOwner, onOpenSettings, style }: {
  value: PayrollCloseNotices['headcount']; isOwner: boolean; onOpenSettings?: () => void; style?: object;
}) {
  if (!value) return null;
  const total = isOwner ? ownerTotalItem(value) : null;
  const action = onOpenSettings ? { label: '설정 보기', onPress: onOpenSettings } : undefined;
  if (value.store_avg != null) {
    return <NoteBox style={style} title={`최근 한 달, 하루 평균 ${averageText(value.store_avg)}명이 일했어요`}
      body={value.setting ? SETTING_TEXT[value.setting] : '매장 설정을 아직 정하지 않았어요. 확인해 주세요.'}
      items={total ? [total] : []} action={action} />;
  }
  if (!total) return null;
  return <NoteBox style={style} title={total.text} body={total.sub} action={action} />;
}

/** 3단계 안내 묶음. 보일 안내가 없으면 자리도 차지하지 않는다. */
export function CloseNoticeGroup({ notices, isOwner, onOpenSettings }: {
  notices: PayrollCloseNotices | null; isOwner: boolean; onOpenSettings?: () => void;
}) {
  if (!notices) return null;
  const five = notices.five_or_more && fiveOrMoreItems(notices.five_or_more).length > 0;
  const head = notices.headcount && (notices.headcount.store_avg != null || (isOwner && ownerTotalItem(notices.headcount)));
  if (!five && !head) return null;
  return (
    <View style={s.group}>
      <FiveOrMoreNotice value={notices.five_or_more} />
      <HeadcountNotice value={notices.headcount} isOwner={isOwner} onOpenSettings={onOpenSettings} />
    </View>
  );
}

const s = StyleSheet.create({
  group: { marginHorizontal: 20, marginTop: 10, gap: 8 },
});
