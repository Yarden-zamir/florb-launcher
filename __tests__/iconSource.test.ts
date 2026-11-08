import { iconRepair, iconSource, repairLine, STUCK_MS, withRetry } from '../web/launcher/src/iconSource';
import { DIAGNOSTIC_TEXT_LIMIT } from '../web/launcher/src/protocol';

describe('the icon file that an app shows', () => {
  const pack = 'https://appassets.androidplatform.net/icons/pack/r-1/icon-a.png';
  const own = 'https://appassets.androidplatform.net/icons/app/a.png?load=1794093000000n1';

  it('reads each file twice, the pack icon first, then the own icon, then nothing (a letter)', () => {
    expect(iconSource([pack, own], [])).toBe(pack);
    expect(iconSource([pack, own], [pack])).toBe(`${pack}?retry=1`);
    expect(iconSource([pack, own], [pack, withRetry(pack)])).toBe(own);
    expect(iconSource([pack, own], [pack, withRetry(pack), own])).toBe(`${own}&retry=1`);
    expect(iconSource([pack, own], [pack, withRetry(pack), own, withRetry(own)])).toBeNull();
  });

  it('skips an app without an icon file', () => {
    expect(iconSource(['', own], [])).toBe(own);
    expect(iconSource(['', ''], [])).toBeNull();
  });
});

describe('the icon self-check', () => {
  const loaded = { complete: true, naturalWidth: 192, pending: false };

  it('leaves an image that drew', () => {
    expect(iconRepair(loaded, 0)).toBeNull();
  });

  it('fails an image that decoded to nothing, at once', () => {
    expect(iconRepair({ ...loaded, naturalWidth: 0 }, 0)).toBe('fail');
  });

  it('fails a load only after it waited STUCK_MS', () => {
    const waiting = { complete: false, naturalWidth: 0, pending: true };
    expect(iconRepair(waiting, STUCK_MS - 1)).toBeNull();
    expect(iconRepair(waiting, STUCK_MS)).toBe('fail');
  });

  it('takes the slow-load tile off an image whose load event never came', () => {
    expect(iconRepair({ ...loaded, pending: true }, 0)).toBe('unmark');
  });
});

describe('the diagnostic line of an icon check', () => {
  it('stays within the limit that the phone takes, also for 8 long file names', () => {
    const names = Array.from({ length: 12 }, (_, index) => `icon-com.example.a.very.long.package.name.number${index}.png (no load event)`);
    const line = repairLine('/launcher/grid.html', names, 40);
    expect(line.length).toBeLessThanOrEqual(DIAGNOSTIC_TEXT_LIMIT);
    expect(line.startsWith('/launcher/grid.html: repaired 12 of 40 icons: icon-com.example')).toBe(true);
  });
});
