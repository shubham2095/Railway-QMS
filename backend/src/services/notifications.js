import { insert, update } from '../db.js';
import { sendMail } from './mailer.js';
import { sendSms } from './sms.js';
import { nowStr } from '../utils/dates.js';

const log = (...args) => {
  if (process.env.NODE_ENV !== 'test') console.log('[notify]', ...args);
};

// Module 12 - notifications are recorded in notification_logs. The send* functions
// email goes out through SMTP when SMTP_HOST is set; sms / whatsapp are still stubs (wire a gateway here).
const senders = {
  async email(user, title, message) {
    log(`[EMAIL] to ${user.email}: ${title} - ${message}`);
    if (user.email) await sendMail(user.email, title || 'RQMS notification', message);
  },
  async sms(user, _title, message, event, extra) {
    log(`[SMS] to ${user.mobile}: ${message}`);
    return sendSms({ mobile: user.mobile, event, vars: extra.smsVars ?? [], text: message });
  },
  async whatsapp(user, _title, message) {
    log(`[WHATSAPP] to ${user.mobile}: ${message}`);
  },
};

/** user: { id, email, mobile } */
/** extra.smsVars: the values of the SMS template's variables, in order. */
export async function notify(user, event, message, title = null, channels = ['email'], extra = {}) {
  for (const channel of channels) {
    const id = await insert('notification_logs', {
      user_id: user.id,
      channel,
      event,
      title,
      message,
      status: 'queued',
    });
    try {
      const sent = await (senders[channel] ?? senders.email)(user, title, message, event, extra);
      await update('notification_logs', id, sent === false ? { status: 'skipped' } : { status: 'sent', sent_at: nowStr(), ...(typeof sent === 'string' ? { response: sent } : {}) });
    } catch (err) {
      await update('notification_logs', id, { status: 'failed', response: String(err.message) });
    }
  }
}
