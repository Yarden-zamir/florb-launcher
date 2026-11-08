/** The context rule form of a focus mode (README R82) and of an automation (README R83). */
import { CONTEXT_CONDITION_KINDS, CONTEXT_LABELS, CONTEXT_LIMITS, WEEKDAYS, WEEKDAY_NAMES, clock, contextText, newContextCondition, parseClock, type ContextCondition, type ContextRule } from '../../launcher/src/rules/context';
import { Button, Field, SectionLabel, Segmented } from './ui';

const MODE_RULE_NOTE =
  'The phone tests the rule, and the first mode in the list whose rule matches is on. A mode that you pick on the phone holds until the rules pick another mode. Wi-Fi and Bluetooth names are what you type here; the phone reads its own networks and keeps them.';

/**
 * A context rule form. `required`: an automation always has a rule, so "By hand only" and the removal of the last
 * condition are not there.
 */
export function WhenFields({
  rule,
  onChange,
  title = 'Turn on when',
  note = MODE_RULE_NOTE,
  required = false,
}: {
  rule: ContextRule | undefined;
  onChange: (rule: ContextRule | undefined) => void;
  title?: string;
  note?: string;
  required?: boolean;
}) {
  const setCondition = (index: number, condition: ContextCondition) => rule !== undefined && onChange({ ...rule, conditions: rule.conditions.map((each, at) => (at === index ? condition : each)) });
  const remove = (index: number) => {
    if (rule === undefined) {
      return;
    }
    const conditions = rule.conditions.filter((_, at) => at !== index);
    onChange(conditions.length === 0 ? undefined : { ...rule, conditions });
  };
  return (
    <>
      <SectionLabel>{title}</SectionLabel>
      <p class="muted small">{note}</p>
      <Segmented
        label="Rule"
        value={rule === undefined ? 'none' : rule.match}
        options={[
          ...(required ? [] : [{ value: 'none' as const, text: 'By hand only', tip: 'No rule: the mode is on only when someone picks it.' }]),
          { value: 'all' as const, text: 'All of', tip: 'Every condition matches.' },
          { value: 'any' as const, text: 'Any of', tip: 'One condition matches.' },
        ]}
        onChange={value => onChange(value === 'none' ? undefined : { match: value, conditions: rule?.conditions ?? [newContextCondition('time')] })}
      />
      {rule?.conditions.map((condition, index) => (
        <div key={index} class="focus-condition" data-kind={condition.kind}>
          <div class="field-row">
            <span class="field-label">{contextText(condition)}</span>
            <Button tip="Remove this condition." disabled={required && rule.conditions.length === 1} onClick={() => remove(index)}>
              Remove
            </Button>
          </div>
          {condition.kind === 'time' && (
            <>
              <Field label="From" tip="Start, HH:MM in 24 hours." value={clock(condition.from)} mono onCommit={text => { const from = parseClock(text); if (from !== null) setCondition(index, { ...condition, from }); }} />
              <Field label="To" tip="End, HH:MM in 24 hours. An end before the start runs past midnight. The same time as the start is the whole day." value={clock(condition.to)} mono onCommit={text => { const to = parseClock(text); if (to !== null) setCondition(index, { ...condition, to }); }} />
              <div class="seg focus-days" role="group" aria-label="Days">
                {WEEKDAYS.map(day => (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={condition.days.includes(day)}
                    data-tip="The days on which the window starts."
                    onClick={() => {
                      const days = condition.days.includes(day) ? condition.days.filter(each => each !== day) : [...condition.days, day].sort();
                      if (days.length > 0) setCondition(index, { ...condition, days });
                    }}
                  >
                    {WEEKDAY_NAMES[day]}
                  </button>
                ))}
              </div>
            </>
          )}
          {condition.kind === 'wifi' && <Field label="Network name" tip="The Wi-Fi name (SSID), in any case." value={condition.ssid} onCommit={ssid => ssid.trim() !== '' && setCondition(index, { ...condition, ssid: ssid.slice(0, CONTEXT_LIMITS.name) })} />}
          {condition.kind === 'bluetooth' && <Field label="Device name" tip="The name of the Bluetooth device as the phone shows it, in any case." value={condition.name} onCommit={name => name.trim() !== '' && setCondition(index, { ...condition, name: name.slice(0, CONTEXT_LIMITS.name) })} />}
        </div>
      ))}
      {rule !== undefined && rule.conditions.length < CONTEXT_LIMITS.conditions && (
        <div class="button-row">
          {CONTEXT_CONDITION_KINDS.map(kind => (
            <Button key={kind} tip={`Add a condition: ${CONTEXT_LABELS[kind]}.`} onClick={() => onChange({ ...rule, conditions: [...rule.conditions, newContextCondition(kind)] })}>
              + {CONTEXT_LABELS[kind]}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
