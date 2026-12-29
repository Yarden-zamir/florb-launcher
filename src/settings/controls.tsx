import React, { useEffect, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, Switch, Text, TextInput, View, type GestureResponderEvent, type Insets, type TextInputProps, useWindowDimensions } from 'react-native';

/** Small building blocks of the settings screen. */

export const palette = {
  background: '#f5f5f7',
  card: '#ffffff',
  text: '#1c1c1e',
  muted: '#6e6e73',
  /** Placeholder signs and text that is off, such as a stepper button at its limit. */
  faint: '#b0b0b8',
  accent: '#3a63d6',
  onAccent: '#ffffff',
  danger: '#c62828',
  border: '#e2e2e6',
  /** The fill of text fields, chips and stepper buttons. */
  field: '#efeff3',
  /** A row or a button under the finger. */
  pressed: '#e4e4ea',
};

/** Extra touch area so a control of 36 dp takes a touch of 48 dp. */
export const HIT_SLOP: Insets = { top: 6, bottom: 6, left: 4, right: 4 };

/** Shows a short message at the bottom of the settings, with Undo when the change has a way back. */
export type Notify = (text: string, undo?: () => void) => void;

/** Back runs `onBack` instead of closing the settings. Null: Back does what it always does. */
export function useBack(onBack: (() => void) | null): void {
  useEffect(() => {
    if (onBack === null) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);
}

export function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.card}>{children}</View>
      {hint !== undefined && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

export function Row({
  label,
  detail,
  children,
  onPress,
  role = 'button',
  checked,
}: {
  label: string;
  detail?: string;
  children?: ReactNode;
  onPress?: () => void;
  role?: 'button' | 'switch' | 'radio';
  /** For a switch or a radio row. */
  checked?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  const content = (
    <>
      {/* With large text (README R91) the control goes under the label. */}
      <View style={[styles.rowText, { flexBasis: 130 * fontScale }]}>
        <Text style={styles.label}>{label}</Text>
        {detail !== undefined && <Text style={styles.detail}>{detail}</Text>}
      </View>
      {children}
    </>
  );
  if (onPress === undefined) {
    return <View style={styles.row}>{content}</View>;
  }
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole={role}
      accessibilityLabel={detail === undefined ? label : `${label}. ${detail}`}
      accessibilityState={checked === undefined ? undefined : { checked }}
    >
      {role === 'radio' && <View style={[styles.radio, checked && styles.radioOn]} />}
      {content}
    </Pressable>
  );
}

export function Toggle({ label, detail, value, onChange }: { label: string; detail?: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Row label={label} detail={detail} onPress={() => onChange(!value)} role="switch" checked={value}>
      {/* The row is the switch for screen readers, so they do not find a second one. */}
      <Switch value={value} onValueChange={onChange} importantForAccessibility="no-hide-descendants" />
    </Row>
  );
}

export function Stepper({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const stepButton = (sign: string, name: string, disabled: boolean, next: number) => (
    <Pressable
      style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]}
      onPress={() => onChange(next)}
      disabled={disabled}
      hitSlop={HIT_SLOP}
      accessibilityRole="button"
      accessibilityLabel={`${name}: ${label}, now ${value}`}
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.stepText, disabled && styles.disabled]}>{sign}</Text>
    </Pressable>
  );
  return (
    <Row label={label}>
      <View style={styles.stepper}>
        {stepButton('−', 'Less', value <= min, Math.max(min, value - step))}
        <Text style={styles.value}>{value}</Text>
        {stepButton('+', 'More', value >= max, Math.min(max, value + step))}
      </View>
    </Row>
  );
}

export function Choice<T extends string>({ label, options, labels, value, onChange }: { label: string; options: ReadonlyArray<T>; labels: Readonly<Record<T, string>>; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.choiceRow}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(option => (
          <Pressable
            key={option}
            style={({ pressed }) => [styles.choice, pressed && styles.pressed, option === value && styles.choiceOn]}
            onPress={() => onChange(option)}
            hitSlop={HIT_SLOP}
            accessibilityRole="radio"
            accessibilityState={{ checked: option === value }}
          >
            <Text style={[styles.choiceText, option === value && styles.choiceTextOn]}>{labels[option]}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function Button({ label, onPress, danger, primary, disabled = false }: { label: string; onPress: (event: GestureResponderEvent) => void; danger?: boolean; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, primary && styles.primary, pressed && styles.pressed]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.buttonText, danger && styles.dangerText, primary && styles.primaryText, disabled && styles.disabled]}>{label}</Text>
    </Pressable>
  );
}

/** A small action at the end of a row. `name` says to screen readers what it acts on. */
export function RowAction({ label, name, danger, onPress }: { label: string; name: string; danger?: boolean; onPress: () => void }) {
  return (
    <Pressable style={({ pressed }) => [styles.rowAction, pressed && styles.pressed]} onPress={onPress} accessibilityRole="button" accessibilityLabel={name}>
      <Text style={[styles.rowActionText, danger && styles.dangerText]}>{label}</Text>
    </Pressable>
  );
}

/** A text field for names, addresses and code: no spelling help, and colours that do not depend on the phone's theme. */
export function Input({ style, ...props }: TextInputProps) {
  return <TextInput autoCapitalize="none" autoCorrect={false} placeholderTextColor={palette.muted} {...props} style={[styles.input, props.multiline && styles.multiline, style]} />;
}

const styles = StyleSheet.create({
  section: { marginTop: 22, paddingHorizontal: 16 },
  sectionTitle: { color: palette.muted, fontSize: 13, fontWeight: '600', marginBottom: 8, marginLeft: 4, textTransform: 'uppercase' },
  card: { backgroundColor: palette.card, borderRadius: 16, overflow: 'hidden' },
  hint: { color: palette.muted, fontSize: 13, marginTop: 6, marginHorizontal: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  rowText: { flexGrow: 1, flexShrink: 1, paddingRight: 12 },
  pressed: { backgroundColor: palette.pressed },
  label: { color: palette.text, fontSize: 16 },
  detail: { color: palette.muted, fontSize: 13, marginTop: 2 },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: palette.muted, marginRight: 12 },
  radioOn: { borderWidth: 6, borderColor: palette.accent },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  stepButton: { minWidth: 40, minHeight: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.field, borderRadius: 10 },
  stepText: { fontSize: 20, color: palette.accent },
  disabled: { color: palette.faint },
  value: { minWidth: 40, paddingHorizontal: 4, textAlign: 'center', fontSize: 16, color: palette.text, fontVariant: ['tabular-nums'] },
  choiceRow: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  choice: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: palette.field },
  choiceOn: { backgroundColor: palette.accent },
  choiceText: { color: palette.text, fontSize: 14 },
  choiceTextOn: { color: palette.onAccent },
  button: { paddingHorizontal: 16, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  buttonText: { color: palette.accent, fontSize: 16 },
  dangerText: { color: palette.danger },
  primary: { backgroundColor: palette.accent },
  primaryText: { color: palette.onAccent, fontWeight: '600', textAlign: 'center' },
  rowAction: { minWidth: 48, minHeight: 48, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  rowActionText: { color: palette.accent, fontSize: 14 },
  input: { marginHorizontal: 16, marginVertical: 10, minHeight: 48, backgroundColor: palette.field, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15, color: palette.text },
  multiline: { minHeight: 80, maxHeight: 240, fontSize: 13, textAlignVertical: 'top' },
});
