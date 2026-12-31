import { InputError } from './errors';

/** Wi-Fi QR payloads ("WIFI:T:WPA;S:ssid;P:password;H:true;;"), as read by iOS/Android cameras. */

export type WifiSecurity = 'WPA' | 'WEP' | 'nopass';

export interface WifiConfig {
  ssid: string;
  password: string;
  security: WifiSecurity;
  hidden: boolean;
}

const escape = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');

export function buildWifi(w: WifiConfig): string {
  if (!w.ssid) throw new InputError('Enter the network name (SSID).', 'ssid');
  if (w.security !== 'nopass' && !w.password) throw new InputError('Enter the Wi-Fi password, or choose "No password".', 'password');
  let s = `WIFI:T:${w.security};S:${escape(w.ssid)};`;
  if (w.security !== 'nopass') s += `P:${escape(w.password)};`;
  if (w.hidden) s += 'H:true;';
  return `${s};`;
}

/** The fields of a WIFI: payload by upper-case key, honouring backslash escapes. Null for other content. */
function wifiFields(text: string): Record<string, string> | null {
  if (!/^WIFI:/i.test(text)) return null;
  const fields: Record<string, string> = {};
  let key = '';
  let val = '';
  let inKey = true;
  for (let i = 5; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      if (inKey) key += text[++i];
      else val += text[++i];
    } else if (inKey && ch === ':') {
      inKey = false;
    } else if (ch === ';') {
      if (key) fields[key.toUpperCase()] = val;
      key = '';
      val = '';
      inKey = true;
    } else if (inKey) key += ch;
    else val += ch;
  }
  return fields.S === undefined ? null : fields;
}

/**
 * Generators disagree on the security type ("WPA2", "WPA3", "WPA/WPA2", "SAE", none at all).
 * Phones expect "WPA" for all of them, so anything with a password that is not WEP is WPA.
 */
function securityOf(type: string, password: string): WifiSecurity {
  if (/^nopass$/i.test(type)) return 'nopass';
  if (/^WEP$/i.test(type)) return 'WEP';
  return password || /WPA|SAE|RSN/i.test(type) ? 'WPA' : 'nopass';
}

/** Parse a WIFI: payload. Returns null for other content. */
export function parseWifi(text: string): WifiConfig | null {
  const f = wifiFields(text);
  if (!f) return null;
  const password = f.P ?? '';
  return {
    ssid: f.S,
    password,
    security: securityOf(f.T ?? '', password),
    hidden: /^true$/i.test(f.H ?? ''),
  };
}

/**
 * True if the payload needs more than a password to join: an enterprise network (user name, EAP
 * method) or a WPA3 password identifier. `WifiConfig` cannot hold those, so rebuilding the code
 * from it would produce one that does not connect.
 */
export function needsExtraWifiLogin(text: string): boolean {
  const f = wifiFields(text);
  return !!f && (/EAP/i.test(f.T ?? '') || ['E', 'A', 'I', 'PH2'].some((k) => !!f[k]));
}
