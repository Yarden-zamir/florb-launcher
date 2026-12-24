/**
 * The page that hands an Access session to Florb on the same phone (docs/remote.md "Sign-in"). Florb opens
 * `/phone?state=<state>` in the person's browser, where their logins and passkeys are. After the Access login, the page
 * shows one button. It opens Florb with the session of the browser.
 *
 * The button is an `intent:` address with Florb's package name, so Android gives the session to Florb and never to
 * another app that claims `florb://`. The session travels as an intent extra, because Android logs intent addresses.
 */
export const PHONE_PATH = '/phone';

const FLORB_PACKAGE = 'com.yardenzamir.florb';
/** What SignInLink.kt makes. Both patterns allow only characters that are safe in the address and in the page. */
const STATE = /^[0-9a-f]{32}$/;
const TOKEN = /^[\w-]+\.[\w-]+\.[\w-]+$/;

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
};

function page(status: number, title: string, body: string): Response {
  return new Response(
    `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>:root{color-scheme:light dark}body{font:18px/1.5 system-ui;max-width:420px;margin:auto;padding:15vh 24px 24px;text-align:center}
h1{font-size:26px;margin:0 0 8px}p{margin:0 0 28px}a{display:block;padding:16px;border-radius:999px;background:#2456c7;color:#fff;font-weight:600;text-decoration:none}</style>
<h1>${title}</h1>${body}</html>`,
    { status, headers: HEADERS },
  );
}

/** `token` is the Access token of this request, already verified (server/access.ts). */
export function phonePage(request: Request, token: string): Response {
  // Only a page that the person opened: no script of another page on this server reads the session with a fetch.
  const destination = request.headers.get('sec-fetch-dest');
  const state = new URL(request.url).searchParams.get('state') ?? '';
  if ((destination !== null && destination !== 'document') || !STATE.test(state) || !TOKEN.test(token)) {
    return page(400, 'Start in Florb', '<p>Open Florb settings &gt; Remote control and tap Sign in.</p>');
  }
  const link = `intent://session?state=${state}#Intent;scheme=florb;package=${FLORB_PACKAGE};S.session=${token};end`;
  return page(200, 'You are signed in', `<p>One more tap and Florb can sync.</p><a href="${link}">Return to Florb</a>`);
}
