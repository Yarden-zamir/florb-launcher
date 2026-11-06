import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

/** Small building blocks of the settings screen. */

export const palette = {
  background: '#f5f5f7',
  card: '#ffffff',
  text: '#1c1c1e',
  muted: '#6e6e73',
  accent: '#3a63d6',
  danger: '#c62828',
  border: '#e2e2e6',
};

export function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
      {hint !== undefined && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

export function Row({ label, detail, children, onPress }: { label: string; detail?: string; children?: ReactNode; onPress?: () => void }) {
  return (
    <Pressable style={({ pressed }) => [styles.row, pressed && onPress && styles.pressed]} onPress={onPress} disabled={!onPress}>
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
    <Row label={label} detail={detail} onPress={() => onChange(!value)}>
      <Switch value={value} onValueChange={onChange} />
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
  return (
    <Row label={label}>
      <View style={styles.stepper}>
        <Pressable style={styles.stepButton} onPress={() => onChange(Math.max(min, value - step))} disabled={value <= min} accessibilityLabel={`Less ${label}`}>
          <Text style={[styles.stepText, value <= min && styles.disabled]}>−</Text>
        </Pressable>
        <Text style={styles.value}>{value}</Text>
        <Pressable style={styles.stepButton} onPress={() => onChange(Math.min(max, value + step))} disabled={value >= max} accessibilityLabel={`More ${label}`}>
          <Text style={[styles.stepText, value >= max && styles.disabled]}>+</Text>
        </Pressable>
      </View>
    </Row>
  );
}

export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<T>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.choiceRow}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices}>
        {options.map(option => (
          <Pressable key={option} style={[styles.choice, option === value && styles.choiceOn]} onPress={() => onChange(option)}>
            <Text style={[styles.choiceText, option === value && styles.choiceTextOn]}>{option}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function Button({ label, onPress, danger, primary }: { label: string; onPress: () => void; danger?: boolean; primary?: boolean }) {
  return (
    <Pressable style={({ pressed }) => [styles.button, primary && styles.primary, pressed && styles.pressed]} onPress={onPress}>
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
  pressed: { backgroundColor: '#ececf0' },
  label: { color: palette.text, fontSize: 16 },
  detail: { color: palette.muted, fontSize: 13, marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  stepButton: { width: 40, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: '#efeff3', borderRadius: 10 },
  stepText: { fontSize: 20, color: palette.accent },
  disabled: { color: '#c5c5cc' },
  value: { width: 40, textAlign: 'center', fontSize: 16, color: palette.text },
  choiceRow: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  choice: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: '#efeff3' },
  choiceOn: { backgroundColor: palette.accent },
  choiceText: { color: palette.text, fontSize: 14 },
  choiceTextOn: { color: '#fff' },
  button: { paddingHorizontal: 16, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  buttonText: { color: palette.accent, fontSize: 16 },
  dangerText: { color: palette.danger },
  primary: { backgroundColor: palette.accent },
  primaryText: { color: '#fff', fontWeight: '600', textAlign: 'center' },
});
