import { parseProviderItems, parseQueryId, type AppEntry, type AppShortcut } from '../web/launcher/src/protocol';
import { calculate } from '../web/launcher/src/search/calculator';
import { localResults, stillMatching } from '../web/launcher/src/search/results';
import { convertUnits } from '../web/launcher/src/search/units';

const app = (label: string, packageName: string): AppEntry => ({ label, packageName, icon: '', ownIcon: '', hidden: false });

describe('calculator', () => {
  it('evaluates sums with the usual order, brackets, powers and percent', () => {
    expect(calculate('2+3*4')?.value).toBe('14');
    expect(calculate('(2+3)*4')?.value).toBe('20');
    expect(calculate('2^3^2')?.value).toBe('512');
    expect(calculate('-2^2')?.value).toBe('-4');
    expect(calculate('15% * 80')?.value).toBe('12');
    expect(calculate('7 ÷ 2')?.value).toBe('3.5');
    expect(calculate('0.1+0.2')?.value).toBe('0.3');
    expect(calculate('6x7=')?.value).toBe('42');
  });

  it('is not a sum for words, single numbers, broken sums and infinite results', () => {
    for (const text of ['maps', '42', '-5', '2+', '(2+3', '1/0', '1..2+1', '2 3']) {
      expect(calculate(text)).toBeNull();
    }
  });
});

describe('unit conversion', () => {
  it('converts between units of one kind, with or without a space and a target', () => {
    expect(convertUnits('5 km to mi')?.value).toBe('3.10686 mi');
    expect(convertUnits('5km in miles')?.value).toBe('3.10686 mi');
    expect(convertUnits('100 c to f')?.value).toBe('212 °F');
    expect(convertUnits('0 K in celsius')?.value).toBe('-273.15 °C');
    expect(convertUnits('3 lb')?.value).toBe('1.36078 kg');
    expect(convertUnits('12 in to cm')?.value).toBe('30.48 cm');
    expect(convertUnits('2 fl oz to ml')?.value).toBe('59.1471 ml');
  });

  it('is not a conversion for other text or units of different kinds', () => {
    for (const text of ['5 km to kg', 'km to mi', 'call mom', '5', '5 parsecs']) {
      expect(convertUnits(text)).toBeNull();
    }
  });
});

describe('search results', () => {
  const apps = [app('Calendar', 'com.cal'), app('Calculator', 'com.calc'), app('Chrome', 'com.android.chrome')];
  const shortcuts: AppShortcut[] = [{ packageName: 'com.android.chrome', id: 'incognito', label: 'New incognito tab' }];

  it('puts the sum first, then apps, then shortcuts, and web search last; Enter opens the first', () => {
    expect(localResults('2+2', apps, shortcuts).map(result => result.kind)).toEqual(['calc', 'web', 'quick']);
    expect(localResults('cal', apps, shortcuts).map(result => result.key)).toEqual(['app:com.cal', 'app:com.calc', 'web', 'quick:maps:cal']);
    expect(localResults('incog', apps, shortcuts).map(result => result.kind)).toEqual(['shortcut', 'web', 'quick']);
    expect(localResults('   ', apps, shortcuts)).toEqual([]);
  });

  it('keeps rows of an older answer only while they fit the new query', () => {
    const rows = [{ name: 'Dana Levi' }, { name: 'Daniel Cohen' }];
    expect(stillMatching(rows, 'dani', row => row.name)).toEqual([{ name: 'Daniel Cohen' }]);
    expect(stillMatching(rows, '', row => row.name)).toEqual([]);
  });
});

describe('search provider messages', () => {
  it('reads items with the same rules as LauncherBridge.kt', () => {
    expect(parseProviderItems([{ id: 'milk', title: 'Milk', subtitle: '2 left' }, { id: 'eggs', title: 'Eggs' }])).toEqual([
      { id: 'milk', title: 'Milk', subtitle: '2 left' },
      { id: 'eggs', title: 'Eggs' },
    ]);
    expect(() => parseProviderItems([{ id: 'a', title: '' }])).toThrow(TypeError);
    expect(() => parseProviderItems([{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }])).toThrow(TypeError);
    expect(() => parseProviderItems(Array.from({ length: 9 }, (_, index) => ({ id: String(index), title: 'T' })))).toThrow(TypeError);
    expect(parseQueryId({ queryId: 3 })).toBe(3);
    expect(() => parseQueryId({ queryId: '3' })).toThrow(TypeError);
  });
});
