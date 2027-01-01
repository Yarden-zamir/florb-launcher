/** What typed text is (README R54): a phone number, an email address, a link, or a verb with a name. */
import { isHttpsAddress } from '../protocol';

const PHONE_CHARS = '0123456789+-() .';
/** A typed number gets Call and Message from this many digits; fewer is more likely a sum. */
export const TYPED_PHONE_DIGITS = 7;

export function digitCount(text: string): number {
  return [...text].filter(char => char >= '0' && char <= '9').length;
}

/** The rule of `SearchRules.isPhoneNumber`: digits, spaces, `+ - ( ) .`, a `+` only at the start, 3 to 20 digits. */
export function isPhoneNumber(text: string): boolean {
  if (text.length > 40 || [...text].some(char => !PHONE_CHARS.includes(char)) || text.indexOf('+', 1) >= 0) {
    return false;
  }
  const digits = digitCount(text);
  return digits >= 3 && digits <= 20;
}

/** The rule of `SearchRules.isEmailAddress`. */
export function isEmailAddress(text: string): boolean {
  if (text.length > 254 || [...text].some(char => char <= ' ' || char === '\u007f' || '?&#/\\<>",'.includes(char))) {
    return false;
  }
  const at = text.indexOf('@');
  if (at <= 0 || at !== text.lastIndexOf('@')) {
    return false;
  }
  const domain = text.slice(at + 1);
  return domain.length >= 3 && domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * The https address of typed text that looks like one: `https://…` as typed, `http://…` and a bare host such as
 * `example.com/page` with https. Null for anything else: a host needs a dot and a top level domain of letters, so
 * `1.5` and `e.g` are no address.
 */
export function typedAddress(text: string): string | null {
  if (text.includes(' ') || text.includes('@')) {
    return null;
  }
  const lower = text.toLocaleLowerCase();
  let address: string;
  if (lower.startsWith('https://')) {
    address = text;
  } else if (lower.startsWith('http://')) {
    address = `https://${text.slice('http://'.length)}`;
  } else if (text.includes(':')) {
    return null;
  } else {
    const host = lower.split('/')[0];
    const top = host.slice(host.lastIndexOf('.') + 1);
    if (!host.includes('.') || top.length < 2 || ![...top].every(char => LETTERS.includes(char))) {
      return null;
    }
    address = `https://${text}`;
  }
  return isHttpsAddress(address) ? address : null;
}

/** The text after one of these words at the start of the query, or null. */
export function afterVerb(text: string, verbs: ReadonlyArray<string>): string | null {
  const lower = text.toLocaleLowerCase();
  const verb = verbs.find(word => lower.startsWith(`${word} `));
  const rest = verb === undefined ? '' : text.slice(verb.length).trim();
  return rest === '' ? null : rest;
}

export const NAVIGATE_VERBS = ['navigate to', 'directions to', 'navigate'];
export const UNINSTALL_VERBS = ['uninstall', 'remove'];
export const INFO_VERBS = ['app info', 'info'];
