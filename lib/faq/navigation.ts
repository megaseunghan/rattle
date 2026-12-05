/** FAQ 화면 사이 이동. 경로 문자열을 한곳에 둔다. */
import { router } from 'expo-router';

export function openFaqItem(id: string): void {
  router.push({ pathname: '/faq/[id]', params: { id } } as never);
}

/** 쓰기 화면. 찾던 말·예시 질문을 채워서 열 수 있다. */
export function openFaqWrite(params: { topic?: string; question?: string } = {}): void {
  router.push({ pathname: '/faq/new', params } as never);
}

export function openFaqEdit(id: string): void {
  router.push({ pathname: '/faq/new', params: { id } } as never);
}

export function openFaqImport(): void {
  router.push('/faq/import' as never);
}

export function openFaqOrder(): void {
  router.push('/faq/order' as never);
}

/** 뒤로 갈 곳이 없으면(알림·주소로 바로 연 경우) 목록으로. */
export function backToFaq(): void {
  if (router.canGoBack()) router.back(); else router.replace('/faq' as never);
}

/** 사장·점장만 여는 FAQ 화면(쓰기·고치기·주제·순서·가져오기). 직원은 앱 경로 차단으로도 막는다(서버도 막는다). */
const FAQ_EDITOR_PATHS = ['/faq/new', '/faq/order', '/faq/import'];

export function isFaqEditorRoute(pathname: string): boolean {
  return FAQ_EDITOR_PATHS.some(path => pathname === path || pathname.startsWith(`${path}/`));
}
