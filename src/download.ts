import { httpsHost } from './config';

const DOWNLOAD_TIMEOUT_MS = 20_000;

/**
 * Downloads a text file from an address that the layout names, so it trusts nothing:
 * - https only, also after redirects; no cookies go with it;
 * - a time limit, and `limit` characters, checked before the body is read when the server names its size.
 * Throws an `Error` with the reason in words.
 */
export async function downloadText(url: string, limit: number, accept: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (httpsHost(url) === null) {
    throw new Error(`${url} is not an https address`);
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { credentials: 'omit', signal: abort.signal, headers: { accept } });
    if (response.url !== '' && httpsHost(response.url) === null) {
      throw new Error('The address sent the download to a page that is not https');
    }
    if (!response.ok) {
      throw new Error(`The address answered ${response.status}`);
    }
    // A character takes at most 4 bytes of UTF-8.
    if (Number(response.headers.get('content-length') ?? '0') > limit * 4) {
      throw new Error(`The file is larger than ${limit} characters`);
    }
    const text = await response.text();
    if (text.length > limit) {
      throw new Error(`The file is larger than ${limit} characters`);
    }
    return text;
  } catch (problem) {
    throw abort.signal.aborted ? new Error(`The address did not answer within ${DOWNLOAD_TIMEOUT_MS / 1000} seconds`) : problem;
  } finally {
    clearTimeout(timer);
  }
}
