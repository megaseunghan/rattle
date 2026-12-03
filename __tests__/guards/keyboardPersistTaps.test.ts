/**
 * 키보드가 떠 있을 때 스크롤 영역 안의 다른 칸·버튼을 누르면, 기본값(never)은 첫 탭을 키보드 내리기에만 쓴다.
 * 그래서 "키보드가 꺼졌다가 다시 눌러야 올라오는" 문제가 생긴다(#175, docs/intent/키보드-입력-흐름.md).
 * 앱의 모든 세로·가로 스크롤 영역은 keyboardShouldPersistTaps를 직접 적는다. 빈 곳을 누르면 키보드는 그대로 내려간다.
 * 시트·모달이 스크롤 안에 들어 있어도 같은 문제가 생기므로 입력칸이 직접 보이지 않는 화면도 예외로 두지 않는다.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const ROOT = path.resolve(__dirname, '../..');
const DIRS = ['app', 'lib'];
const SCROLL_TAGS = new Set(['ScrollView', 'FlatList', 'SectionList', 'DraggableFlatList', 'Animated.ScrollView', 'Animated.FlatList', 'KeyboardAwareScrollView']);

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

const ALLOWED_VALUES = new Set(['handled', 'always']);

function missingIn(file: string): string[] {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      // 값은 'handled'(또는 빈 곳 탭에도 키보드를 남길 때 'always')만 통과한다. 'never'·표현식·스프레드는 막는다.
      const has = node.attributes.properties.some(prop =>
        ts.isJsxAttribute(prop) && prop.name.getText(source) === 'keyboardShouldPersistTaps'
        && !!prop.initializer && ts.isStringLiteral(prop.initializer) && ALLOWED_VALUES.has(prop.initializer.text));
      if (SCROLL_TAGS.has(tag) && !has) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        found.push(`${path.relative(ROOT, file)}:${line + 1} <${tag}>`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('스크롤 영역의 키보드 탭 설정', () => {
  it('모든 ScrollView·FlatList가 keyboardShouldPersistTaps를 적는다', () => {
    const missing = DIRS.flatMap(dir => listFiles(path.join(ROOT, dir))).flatMap(missingIn);
    expect(missing).toEqual([]);
  });
});
