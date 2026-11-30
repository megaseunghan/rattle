/* Hallmark · genre: modern-minimal · macrostructure: Workbench · design-system: DESIGN.md · designed-as-app */
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { Colors } from '../../../constants/colors';
import { Radius, Type } from '../../../constants/designTokens';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'text' | 'pill' | 'kakao';

interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  testID?: string;
}

export function Button({ label, onPress, variant = 'primary', disabled = false, loading = false, testID }: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={isDisabled ? undefined : onPress}
      style={({ pressed }) => [
        styles.base,
        variantStyles[variant],
        isDisabled && variant === 'primary' && styles.primaryDisabled,
        isDisabled && variant !== 'primary' && styles.disabled,
        pressed && !isDisabled && styles.pressed,
      ]}
    >
      <Text accessible={false} style={[styles.label, textStyles[variant], isDisabled && variant === 'primary' && styles.primaryDisabledText, loading && styles.hiddenLabel]}>
        {label}
      </Text>
      {loading && (
        <ActivityIndicator style={styles.spinner} color={variant === 'primary' ? Colors.gray500 : loadingIndicatorColor[variant]} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { textAlign: 'center', flexShrink: 1 },
  hiddenLabel: { opacity: 0 },
  spinner: { position: 'absolute' },
  pressed: {
    opacity: 0.95,
  },
  disabled: { opacity: 0.5 },
  primaryDisabled: {
    backgroundColor: Colors.gray200,
  },
  primaryDisabledText: {
    color: Colors.gray500,
  },
});

const variantStyles = StyleSheet.create({
  primary: {
    backgroundColor: Colors.action,
    borderRadius: Radius.field,
    paddingVertical: 15,
    width: '100%',
  },
  secondary: {
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.gray200,
    borderRadius: Radius.field,
    paddingVertical: 15,
    width: '100%',
  },
  danger: {
    backgroundColor: Colors.white,
    borderWidth: 1.5,
    borderColor: Colors.negative,
    borderRadius: Radius.field,
    paddingVertical: 15,
    width: '100%',
  },
  kakao: {
    flexDirection: 'row',
    backgroundColor: Colors.kakao.bg,
    borderRadius: Radius.field,
    paddingVertical: 15,
    width: '100%',
  },
  text: {
    paddingVertical: 10,
  },
  pill: {
    backgroundColor: Colors.tinted,
    borderRadius: Radius.pill,
    paddingVertical: 9,
    paddingHorizontal: 18,
    alignSelf: 'flex-start',
  },
});

const textStyles = StyleSheet.create({
  primary: {
    fontSize: Type.md,
    fontWeight: '700',
    color: Colors.white,
  },
  secondary: {
    fontSize: Type.base,
    fontWeight: '700',
    color: Colors.gray600,
  },
  danger: {
    fontSize: Type.base,
    fontWeight: '700',
    color: Colors.negative,
  },
  kakao: {
    fontSize: Type.md,
    fontWeight: '700',
    color: Colors.kakao.text,
  },
  text: {
    fontSize: Type.sm,
    fontWeight: '600',
    color: Colors.action,
    textAlign: 'center',
  },
  pill: {
    fontSize: Type.sm,
    fontWeight: '600',
    color: Colors.action,
  },
});

const loadingIndicatorColor: Record<ButtonVariant, string> = {
  primary: Colors.white,
  secondary: Colors.primary,
  danger: Colors.negative,
  kakao: Colors.kakao.text,
  text: Colors.action,
  pill: Colors.primary,
};
