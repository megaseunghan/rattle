import { Redirect } from 'expo-router';

/** S34 손익 공유는 열람 설정(S48)의 '손익' 줄로 합쳤다(2026-12-03, 질문함 RQ-40). 같은 값(financial_share_scope)을 쓴다. */
export default function FinancialSharingRedirect() {
  return <Redirect href="/settings/store-visibility" />;
}
