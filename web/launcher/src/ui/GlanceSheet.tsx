/** The settings of an At a Glance tile (README R74): status lines, units, the weather's city and the weather app. */
import { useState } from 'preact/hooks';
import { press } from '../press';
import { GLANCE_LINES, TEMPERATURE_UNITS, type GlanceTile, type TemperatureUnit } from '../model';
import { GLANCE_CITY_LIMIT, type AppEntry } from '../protocol';
import { withCity, withWeatherApp } from '../glance';
import { call } from '../store';
import { AppList } from './GesturesSheet';
import { Choice, Sheet, SheetButton, Stepper } from './Sheet';

const UNIT_NAMES: Record<TemperatureUnit, string> = { celsius: '°C', fahrenheit: '°F' };

export function GlanceSheet({
  tile,
  apps,
  bottom,
  locationAllowed,
  onChange,
  onClose,
}: {
  tile: GlanceTile;
  apps: ReadonlyArray<AppEntry>;
  bottom: number;
  locationAllowed: boolean;
  onChange: (tile: GlanceTile) => void;
  onClose: () => void;
}) {
  const [city, setCity] = useState(tile.city ?? '');
  const [picking, setPicking] = useState(false);
  if (picking) {
    return (
      <AppList
        title="Weather app"
        apps={apps}
        bottom={bottom}
        onClose={() => setPicking(false)}
        onPick={app => {
          onChange(withWeatherApp(tile, app.packageName));
          setPicking(false);
        }}
      />
    );
  }
  const unitNames = TEMPERATURE_UNITS.map(unit => UNIT_NAMES[unit]);
  const commitCity = () => {
    const next = withCity(tile, city);
    if (next !== null && next.city !== tile.city) {
      onChange(next);
    }
  };
  const weatherApp = tile.weatherApp === undefined ? undefined : apps.find(app => app.packageName === tile.weatherApp);
  return (
    <Sheet title="At a Glance" bottom={bottom} onClose={onClose}>
      <Stepper label="Status lines" value={tile.lines} range={GLANCE_LINES} onChange={lines => onChange({ ...tile, lines })} />
      <p class="row-detail">A pane shows a line here when its page has &lt;meta name="florb-glance"&gt;. The tile keeps room for these lines.</p>
      <Choice
        label="Temperature"
        options={unitNames}
        value={UNIT_NAMES[tile.units]}
        onChange={name => onChange({ ...tile, units: TEMPERATURE_UNITS.find(unit => UNIT_NAMES[unit] === name) ?? tile.units })}
      />
      <div class="row wrap">
        <span class="row-label">Weather city</span>
        <input
          class="picker-filter"
          aria-label="Weather city"
          placeholder={locationAllowed ? 'Empty: where the phone is' : 'A city, or allow location'}
          value={city}
          maxLength={GLANCE_CITY_LIMIT}
          onFocus={() => call({ type: 'showKeyboard' })}
          onInput={event => setCity(event.currentTarget.value)}
          onKeyDown={event => event.key === 'Enter' && event.currentTarget.blur()}
          onBlur={commitCity}
        />
      </div>
      {!locationAllowed && tile.city === undefined && <SheetButton label="Allow location" onPress={() => call({ type: 'requestPermission', permission: 'location' })} />}
      <p class="row-detail">The weather comes from Open-Meteo with the city, or with the phone's place rounded to about 1 km. Nothing else goes there.</p>
      <div class="row" role="button" aria-label="Weather app" onPointerDown={event => press(event, { onTap: () => setPicking(true) })}>
        <span class="row-label">A tap on the weather opens</span>
        <span class="row-value">{weatherApp?.label ?? tile.weatherApp ?? 'A web search'}</span>
      </div>
      {tile.weatherApp !== undefined && (
        <SheetButton
          label="Use a web search"
          onPress={() => onChange(withWeatherApp(tile, null))}
        />
      )}
    </Sheet>
  );
}
