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

/** Parse a WIFI: payload, honouring backslash escapes. Returns null for other content. */
export function parseWifi(text: string): WifiConfig | null {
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
  if (fields.S === undefined) return null;
  const t = (fields.T || 'nopass').toUpperCase();
  return {
    ssid: fields.S,
    password: fields.P ?? '',
    security: t === 'WPA' || t === 'WPA2' || t === 'SAE' ? 'WPA' : t === 'WEP' ? 'WEP' : 'nopass',
    hidden: /^true$/i.test(fields.H ?? ''),
  };
}
