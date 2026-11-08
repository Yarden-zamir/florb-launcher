import { iconSource, withRetry } from '../web/launcher/src/iconSource';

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
