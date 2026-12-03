/** M07 카테고리 시트 문구(2026-12-03 확정: 재고·매입 모두 '카테고리' 한 낱말). 화면 없이 테스트할 수 있게 순수 함수만 둔다. */

/** 지울 수 없는 기본 카테고리. 지운 카테고리의 품목·매입이 여기로 옮겨진다. */
export const FALLBACK_CATEGORY = '기타';

/**
 * 호출부가 예전 제목('재고 분류 고치기', '매입 카테고리 관리')을 넘겨도 '재고 카테고리'·'매입 카테고리'로 맞춘다.
 * 확인창 문구의 '분류'도 '카테고리'로 바꾼다.
 */
export function categorySheetCopy(title: string, removeHint: string): { title: string; removeHint: string } {
  const normalizedTitle = title.replace(/\s*(관리|고치기|편집)$/, '').replace(/분류/g, '카테고리').trim();
  return {
    title: normalizedTitle || '카테고리',
    removeHint: removeHint.replace(/분류/g, '카테고리'),
  };
}
