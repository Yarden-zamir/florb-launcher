import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View, type Insets } from 'react-native';
import { asLabel } from '../config';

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
  checked,
}: {
  label: string;
  detail?: string;
  children?: ReactNode;
  onPress?: () => void;
  /** A row that turns a setting on or off: screen readers call it a switch. */
  checked?: boolean;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && onPress && styles.pressed]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={checked !== undefined ? 'switch' : onPress ? 'button' : undefined}
      accessibilityState={checked !== undefined ? { checked } : undefined}
    >
      <View style={styles.rowText}>
        <Text style={styles.label}>{label}</Text>
        {detail !== undefined && <Text style={styles.detail}>{detail}</Text>}
      </View>
      {children}
    </Pressable>
  );
}

export function Toggle({ label, detail, value, onChange }: { label: string; detail?: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Row label={label} detail={detail} onPress={() => onChange(!value)} checked={value}>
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
      accessibilityLabel={`${name} ${label}`}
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

export function Choice<T extends string>({
  label,
  options,
  value,
  labels,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<T>;
  value: T;
  /** The text of an option. Without one, the option with a capital first letter. */
  labels?: Partial<Record<T, string>>;
  onChange: (value: T) => void;
}) {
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
            <Text style={[styles.choiceText, option === value && styles.choiceTextOn]}>{labels?.[option] ?? asLabel(option)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function Button({ label, onPress, danger, primary }: { label: string; onPress: () => void; danger?: boolean; primary?: boolean }) {
  return (
    <Pressable style={({ pressed }) => [styles.button, primary && styles.primary, pressed && styles.pressed]} onPress={onPress} accessibilityRole="button">
      <Text style={[styles.buttonText, danger && styles.dangerText, primary && styles.primaryText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 22, paddingHorizontal: 16 },
  sectionTitle: { color: palette.muted, fontSize: 13, fontWeight: '600', marginBottom: 8, marginLeft: 4, textTransform: 'uppercase' },
  card: { backgroundColor: palette.card, borderRadius: 16, overflow: 'hidden' },
  hint: { color: palette.muted, fontSize: 13, marginTop: 6, marginHorizontal: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  rowText: { flex: 1, paddingRight: 12 },
  pressed: { backgroundColor: palette.pressed },
  label: { color: palette.text, fontSize: 16 },
  detail: { color: palette.muted, fontSize: 13, marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  stepButton: { width: 40, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.field, borderRadius: 10 },
  stepText: { fontSize: 20, color: palette.accent },
  disabled: { color: palette.faint },
  value: { width: 40, textAlign: 'center', fontSize: 16, color: palette.text, fontVariant: ['tabular-nums'] },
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
});
