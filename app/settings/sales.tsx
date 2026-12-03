import { Redirect } from 'expo-router';

/** S38 '일 정산 시간'은 매장 정보(S39)의 '마감 시간' 시트로 합쳤다(2026-12-03, 질문함 RQ-40). 예전 주소는 그 시트를 연다. */
export default function SalesSettingsRedirect() {
  return <Redirect href={{ pathname: '/settings/store', params: { sheet: 'close' } }} />;
}
