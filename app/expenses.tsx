import { ExpensesPanel } from '../lib/components/ExpensesPanel';
import { SectionShell } from '../lib/components/section/SectionShell';

/** 더보기 바로가기 화면(상단 바 '매장 › 비용'). */
export default function ExpensesScreen() {
  return <SectionShell title="비용"><ExpensesPanel /></SectionShell>;
}
