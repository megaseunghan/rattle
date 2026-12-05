import { render } from '@testing-library/react-native';
import { Oreumi, OREUMI_SMALL_BELOW } from '../../lib/components/brand/Oreumi';

it('기본은 이미지로 읽히고 표정 이름을 접근성 이름으로 쓴다', () => {
  const view = render(<Oreumi expression="sleep" size={112} />);
  expect(view.getByLabelText('자고 있는 오름이')).toBeTruthy();
});

it('장식이면 스크린 리더에서 숨긴다', () => {
  const view = render(<Oreumi expression="basic" size={28} decorative />);
  const svg = view.getByTestId('oreumi-basic', { includeHiddenElements: true });
  expect(svg.props.accessible).toBe(false);
  expect(view.queryByLabelText('오름이')).toBeNull();
});

it('64pt 미만이면 작은 크기용 얼굴(큰 눈)을 쓴다', () => {
  const eyeRadii = (size: number) => {
    const view = render(<Oreumi expression="basic" size={size} />);
    const radii = view.UNSAFE_root.findAll(node => (node.type as unknown) === 'RNSVGCircle').map(node => node.props.r);
    view.unmount();
    return radii;
  };
  expect(OREUMI_SMALL_BELOW).toBe(64);
  expect(eyeRadii(28)).toEqual([11, 11]);
  expect(eyeRadii(64)).toEqual([6.5, 6.5]);
});
