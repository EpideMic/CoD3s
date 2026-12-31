/**
 * Plausibility checks for the content (SPEC F4d). The scan check only proves that the model
 * matches the content; these catch content that scans fine but is probably a mistake. They are
 * hints: they never block a download.
 */
import { parseWifi, type WifiConfig } from './wifi';

export interface ContentCheck {
  warnings: string[];
  /** The content with "https://" in front, if it looks like a link without it. */
  withScheme?: string;
  /** The content as a link the user can open to check it. */
  link?: string;
}

/** Zero-width and direction marks nobody types on purpose (the emoji joiner U+200D is fine). */
const HIDDEN_CHARS = /[\u200B\u200E\u200F\u2060\uFEFF]/;
const HTTP = /^https?:\/\/(?=[^/])/i;
/** "htps://", "http//", "https:/", … */
const BROKEN_HTTP = /^([htps]{3,7}\s?[:;]?\/{1,3}\S|https?:(?!\/\/))/i;
/** One word that ends like a domain name, optionally with a port and a path. */
const BARE_DOMAIN = /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(:\d+)?([/?#]\S*)?$/u;
const COMMA_DOMAIN = /^(www[.,]\S*|[\p{L}\p{N}.-]+),(com|net|org|info|eu|de|at|ch|fr|it|es|nl|uk|io|co)([/?#]\S*)?$/iu;

export function checkContent(text: string): ContentCheck {
  const wifi = parseWifi(text);
  const out = wifi ? { warnings: wifiWarnings(wifi) } : checkText(text);
  if (HIDDEN_CHARS.test(text)) out.warnings.push('The content has an invisible character in it, often from copying. Typing it again removes it.');
  return out;
}

function wifiWarnings(w: WifiConfig): string[] {
  const out: string[] = [];
  const edgeSpace = (s: string) => s !== s.trim();
  if (edgeSpace(w.ssid)) out.push('The network name starts or ends with a space.');
  if (new TextEncoder().encode(w.ssid).length > 32) out.push('The network name is too long: Wi-Fi allows 32 characters, fewer with accents or emoji.');
  if (w.security === 'nopass') return out;
  if (edgeSpace(w.password)) out.push('The password starts or ends with a space.');
  if (w.security === 'WPA') {
    const n = w.password.length;
    if (n < 8) out.push(`The password is too short: WPA passwords have at least 8 characters, this one has ${n}.`);
    else if (n > 63 && !/^[0-9a-f]{64}$/i.test(w.password)) out.push(`The password is too long: WPA passwords have at most 63 characters, this one has ${n}.`);
  }
  return out;
}

function checkText(text: string): ContentCheck {
  if (HTTP.test(text)) return checkLink(text);
  if (BROKEN_HTTP.test(text)) return { warnings: ['The start of the link looks mistyped. It should be https:// or http://.'] };
  if (COMMA_DOMAIN.test(text)) return { warnings: ['This looks like a link with a comma where a dot should be.'] };
  if (BARE_DOMAIN.test(text)) {
    return { warnings: ['If this is a link, add https:// in front. Without it, some phones only show it as text.'], withScheme: `https://${text}` };
  }
  return { warnings: [] };
}

function checkLink(text: string): ContentCheck {
  if (/\s/.test(text)) return { warnings: ['The link has a space or line break in it, so phones may cut it off there.'] };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { warnings: ['This link is not a valid web address.'] };
  }
  const host = url.hostname;
  const known = host === 'localhost' || host.startsWith('[') || /^[a-z0-9_-]+(\.[a-z0-9_-]+)+\.?$/i.test(host);
  return known ? { warnings: [], link: url.href } : { warnings: [`Check the address “${host}”: it doesn't look like a complete website name.`], link: url.href };
}
