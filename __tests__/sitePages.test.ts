/* eslint-disable no-script-url -- the tests check that script links are blocked */
import {
  SITE_PAGES,
  destination,
  outsideLink,
  type SitePage,
} from '../src/sitePages';

const page: SitePage = {
  id: 'test',
  label: 'Test',
  url: 'https://app.example.com/',
  appHosts: ['app.example.com'],
  signInHosts: ['github.com'],
  themeColor: '#000000',
};

describe('site pages', () => {
  it('start on an https page of their own app hosts', () => {
    for (const sitePage of SITE_PAGES) {
      expect(destination(sitePage, sitePage.url)).toBe('page');
    }
  });

  it('keep app and sign-in pages inside and send everything else out', () => {
    expect(destination(page, 'https://APP.example.com/x?y#z')).toBe('page');
    expect(destination(page, 'https://github.com/login/oauth/authorize')).toBe(
      'sign-in',
    );
    expect(destination(page, 'http://app.example.com/')).toBe('outside');
    expect(destination(page, 'https://app.example.com.evil.test/')).toBe(
      'outside',
    );
    expect(destination(page, 'https://app.example.com@evil.test/')).toBe(
      'outside',
    );
    expect(destination(page, 'https://www.shufersal.co.il/online/')).toBe(
      'outside',
    );
    expect(destination(page, 'javascript:alert(1)')).toBe('outside');
  });
});

describe('outsideLink', () => {
  it('opens web and app links as they are, and blocks local or script links', () => {
    expect(outsideLink('https://www.shufersal.co.il/x')).toEqual({
      url: 'https://www.shufersal.co.il/x',
      fallback: null,
    });
    expect(outsideLink('t3-thread://v2/a/b')).toEqual({
      url: 't3-thread://v2/a/b',
      fallback: null,
    });
    for (const blocked of [
      'javascript:alert(1)',
      'file:///sdcard/x',
      'content://x',
      'data:text/html,x',
      'not a link',
    ]) {
      expect(outsideLink(blocked)).toBeNull();
    }
  });

  it('turns an intent link into its app address with the https fallback', () => {
    const fallback = 'https://t3.example.com/a/b';
    expect(
      outsideLink(
        `intent://v2/a/b#Intent;scheme=t3-thread;package=com.example.t3;S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
      ),
    ).toEqual({ url: 't3-thread://v2/a/b', fallback });
    expect(
      outsideLink(
        'intent://x#Intent;scheme=javascript;S.browser_fallback_url=javascript%3Aalert(1);end',
      ),
    ).toBeNull();
  });
});
