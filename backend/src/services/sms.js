import { config } from '../config/index.js';

/** Messages "sent" in test mode (the tests read them from here). */
export const smsOutbox = [];

/** 10-digit Indian mobile number from whatever was typed (+91, 0, spaces); null when it is not one. */
export function indianMobile(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(n) ? n : null;
}

// event -> the DLT template of that SMS (SMS_TEMPLATE_PRIORITY ...). Events without a template are not sent as SMS.
const templateOf = (event) => ({ application_forwarded_employee: config.sms.templates.priority })[event] || '';

/**
 * Send one SMS through the configured gateway (SMS_PROVIDER = fast2sms | msg91). Indian DLT rules: the text must match an
 * approved template, so the template id and its variables (in order) are sent, not free text.
 * Resolves true when the gateway accepted it, false when nothing was sent (no gateway / no template / no valid number).
 */
export async function sendSms({ mobile, event, vars = [], text }) {
  const to = indianMobile(mobile);
  if (!to) return false;
  const template = templateOf(event);
  if (process.env.NODE_ENV === 'test') { smsOutbox.push({ to, event, vars, text }); return true; }
  const { provider, apiKey, senderId } = config.sms;
  if (!provider || !apiKey || !template) {
    if (process.env.NODE_ENV !== 'production') console.log(`[sms] (not configured) to ${to}: ${text}`);
    return false;
  }
  let res;
  if (provider === 'fast2sms') {
    res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: { authorization: apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ route: 'dlt', sender_id: senderId, message: template, variables_values: vars.join('|'), numbers: to }),
    });
  } else if (provider === 'msg91') {
    res = await fetch('https://control.msg91.com/api/v5/flow/', {
      method: 'POST',
      headers: { authkey: apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ template_id: template, short_url: '0', recipients: [{ mobiles: `91${to}`, ...Object.fromEntries(vars.map((v, i) => [`var${i + 1}`, v])) }] }),
    });
  } else {
    throw new Error(`Unknown SMS_PROVIDER "${provider}" (use fast2sms or msg91).`);
  }
  const body = await res.text();
  if (!res.ok) throw new Error(`SMS gateway ${res.status}: ${body.slice(0, 200)}`);
  return true;
}
