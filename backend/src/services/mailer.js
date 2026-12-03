import nodemailer from 'nodemailer';
import { config } from '../config/index.js';

/** Messages "sent" while no SMTP server is configured in test mode (the tests read the reset code from here). */
export const outbox = [];

let transport;
const smtp = () => {
  if (!config.mail.host) return null;
  transport ??= nodemailer.createTransport({
    host: config.mail.host,
    port: config.mail.port,
    secure: config.mail.secure,
    auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
  });
  return transport;
};

/** Send a plain-text e-mail. Resolves true when it was handed to the SMTP server. */
export async function sendMail(to, subject, text) {
  const t = smtp();
  if (t) {
    await t.sendMail({ from: config.mail.from, to, subject, text });
    return true;
  }
  if (process.env.NODE_ENV === 'test') outbox.push({ to, subject, text });
  else if (process.env.NODE_ENV !== 'production') console.log(`[mail] (no SMTP configured) to ${to}: ${subject}\n${text}`);
  else console.warn('[mail] SMTP is not configured (set SMTP_HOST, SMTP_USER, SMTP_PASS); e-mail not sent.');
  return false;
}
