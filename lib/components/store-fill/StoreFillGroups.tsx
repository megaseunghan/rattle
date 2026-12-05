import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { BreakPayType, StoreBreakRule } from '../../../types';
import { Colors } from '../../../constants/colors';
import { Fonts } from '../../../constants/fonts';
import { isStoreFillGroupDone, type StoreFillValues } from '../../utils/storeFill';
import { dayLabel, describePaySchedule, paydayRowLabel } from '../../utils/payday';
import { FillRow } from './FillParts';
import {
  ENTITY_OPTIONS, HEADCOUNT_OPTIONS, HOLIDAY_OPTIONS, INDUSTRY_UNLISTED, INSURANCE_OPTIONS, VAT_OPTIONS, optionTitle,
} from './storeFillCopy';
import { BREAK_ROW_LABELS, BREAK_SAVED_NEEDS_REFRESH, breakRowValue, currentBreakRule } from './breakRuleValues';

export type FillSheetKind = 'close' | 'pay' | 'holiday' | 'headcount' | 'business' | 'bizNumber' | 'insurance' | 'industry'
  | 'breakHourly' | 'breakMonthly';

export const BREAK_SHEETS: Readonly<Record<BreakPayType, FillSheetKind>> = { hourly: 'breakHourly', monthly: 'breakMonthly' };

export interface StoreFillGroupsProps {
  values: StoreFillValues;
  readOnly: boolean;
  /** 산재 업종 이름. '목록에 없어요'를 고른 경우도 여기서 받는다. */
  industryLabel: string | null;
  onOpen: (sheet: FillSheetKind) => void;
  /**
   * 휴게 시간(O6). 채우기 개수에는 넣지 않는다. undefined면 묶음을 그리지 않는다(관리자 아님),
   * null이면 불러오는 중·실패(failed)로 값 대신 안내를 보인다.
   */
  breakRules?: { rules: readonly StoreBreakRule[] | null; failed: boolean; needsRefresh: boolean; onRetry: () => void };
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle} accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

/** 마저 채우기 4묶음(급여 날짜·직원 수·사업자·4대보험). */
export function StoreFillGroups({ values, readOnly, industryLabel, onOpen, breakRules }: StoreFillGroupsProps) {
  const paydayDone = isStoreFillGroupDone('payday', values);
  const close = values.payroll_close_day;
  const payDay = values.payday_day;
  const offset = values.payday_month_offset;
  const payLabel = payDay != null && offset != null ? paydayRowLabel(offset, payDay) : null;
  const businessLabel = values.business_entity_type && values.vat_type
    ? `${optionTitle(ENTITY_OPTIONS, values.business_entity_type)} · ${optionTitle(VAT_OPTIONS, values.vat_type)}` : null;
  const row = (sheet: FillSheetKind) => (readOnly ? undefined : () => onOpen(sheet));
  return (
    <>
      <Group title="급여 날짜">
        <FillRow label="매월 마감일" value={close != null ? dayLabel(close) : null} readOnly={readOnly} onPress={row('close')} />
        <FillRow label="지급일" value={payLabel} readOnly={readOnly} onPress={row('pay')} />
        <FillRow label="지급일이 쉬는 날이면" value={paydayDone ? optionTitle(HOLIDAY_OPTIONS, values.payday_holiday_rule ?? 'before') : null}
          readOnly={readOnly} onPress={row('holiday')} />
        {paydayDone && close != null && payDay != null && offset != null
          ? <Text style={styles.note}>{describePaySchedule(close, offset, payDay)}</Text> : null}
      </Group>
      {breakRules ? <BreakGroup {...breakRules} readOnly={readOnly} onOpen={onOpen} /> : null}
      <Group title="직원 수">
        <FillRow label="상시 근로자" value={optionTitle(HEADCOUNT_OPTIONS, values.headcount_class)} readOnly={readOnly} onPress={row('headcount')} />
      </Group>
      <Group title="사업자">
        <FillRow label="사업자 유형" value={businessLabel} readOnly={readOnly} onPress={row('business')} />
        <FillRow label="사업자번호" optional value={values.business_number || null} readOnly={readOnly} onPress={row('bizNumber')} />
      </Group>
      <Group title="4대보험">
        <FillRow label="4대보험 가입" value={optionTitle(INSURANCE_OPTIONS, values.social_insurance_enrolled)} readOnly={readOnly} onPress={row('insurance')} />
        {values.social_insurance_enrolled === true
          ? <FillRow label="산재보험 업종" value={industryLabel} readOnly={readOnly} onPress={row('industry')} /> : null}
        {values.social_insurance_enrolled === true && values.industrial_accident_industry === INDUSTRY_UNLISTED
          ? <Text style={styles.note}>목록에 없는 업종이면 손익에 산재보험을 넣지 않아요.</Text> : null}
      </Group>
    </>
  );
}

/** 휴게 시간 묶음(시급제·월급제). 불러오지 못하면 '없음'으로 보이지 않게 다시 불러오기를 둔다. */
function BreakGroup({ rules, failed, needsRefresh, onRetry, readOnly, onOpen }: NonNullable<StoreFillGroupsProps['breakRules']> & {
  readOnly: boolean; onOpen: (sheet: FillSheetKind) => void;
}) {
  const types: BreakPayType[] = ['hourly', 'monthly'];
  // 저장은 됐는데 다시 불러오지 못했으면 지난 값으로 다시 저장하지 않게 줄을 잠그고 다시 불러오기만 둔다.
  const locked = readOnly || !rules || needsRefresh;
  return (
    <Group title="휴게 시간">
      {failed && !rules
        ? <FillRow label="휴게 시간을 불러오지 못했어요" value="다시 불러오기" onPress={onRetry} />
        : types.map(type => (
          <FillRow key={type} label={BREAK_ROW_LABELS[type]} readOnly={locked}
            value={rules ? breakRowValue(currentBreakRule(rules, type)) : '불러오는 중'}
            onPress={locked ? undefined : () => onOpen(BREAK_SHEETS[type])} />
        ))}
      {needsRefresh ? <FillRow label={BREAK_SAVED_NEEDS_REFRESH} value="다시 불러오기" onPress={onRetry} /> : null}
    </Group>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: 28 },
  groupTitle: { fontFamily: Fonts.wantedSemiBold, fontSize: 13, color: Colors.gray500, marginBottom: 2 },
  note: { fontFamily: Fonts.wantedRegular, fontSize: 12, lineHeight: 19, color: Colors.gray500, marginTop: 10 },
});
