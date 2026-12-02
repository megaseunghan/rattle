import { ExpensesScreen } from '../lib/components/expenses/ExpensesScreen';
import { SectionShell } from '../lib/components/section/SectionShell';

/** 더보기 바로가기 화면(상단 바 '매장 › 비용'). S06 v2 비용 달력. */
export default function ExpensesRoute() {
  return <SectionShell title="비용"><ExpensesScreen /></SectionShell>;
}
