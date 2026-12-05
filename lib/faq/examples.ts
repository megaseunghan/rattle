/** 빈 FAQ에서 고르는 예시 질문 8개(확정 시안 faq-v1, 2026-12-05). 누르면 주제·질문이 채워진 쓰기 화면이 열린다. */
export interface FaqExample { topic: string; question: string }

export const FAQ_EXAMPLES: readonly FaqExample[] = [
  { topic: '포스·결제', question: '포스 마감 어떻게 해요?' },
  { topic: '포스·결제', question: '카드 결제 취소는 어떻게 해요?' },
  { topic: '오픈·마감', question: '오픈 때 제일 먼저 할 일은요?' },
  { topic: '오픈·마감', question: '마감 때 꼭 확인할 것은요?' },
  { topic: '재고·물품', question: '재고가 부족하면 누구한테 말해요?' },
  { topic: '재고·물품', question: '택배로 온 물건은 어디에 둬요?' },
  { topic: '근무·출퇴근', question: '출퇴근 QR이 안 찍히면 어떻게 해요?' },
  { topic: '위생·청소', question: '냉장고 날짜 표시는 어떻게 붙여요?' },
];

/** 주제가 하나도 없을 때 쓰기 화면에 보여 줄 주제 칩. */
export const FAQ_DEFAULT_TOPICS: readonly string[] = ['포스·결제', '오픈·마감', '재고·물품', '근무·출퇴근', '위생·청소'];
