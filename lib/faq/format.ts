/** FAQ 화면 문구 조립. */

/** 가져온 뒤 안내: '질문 5개를 가져왔어요. 이미 있던 2개는 건너뛰었어요.' */
export function faqImportDoneMessage(imported: number, skipped: number): string {
  const head = imported > 0 ? `질문 ${imported}개를 가져왔어요.` : '새로 가져온 질문이 없어요.';
  return skipped > 0 ? `${head} 이미 있던 ${skipped}개는 건너뛰었어요.` : head;
}

/** 서버가 '없는 질문'이라고 한 오류(이미 지워짐). */
export function isFaqNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && String((error as { message?: unknown }).message ?? '').includes('FAQ_NOT_FOUND');
}
