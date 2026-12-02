import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import nodemailer from 'nodemailer';

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Build the login email. Plain text first; the HTML part is the same text with one link and no
 * images, so there is nothing to track.
 */
export function loginMessage({ to, siteName, code, link }) {
  const subject = `Kod logowania do edycji strony ${siteName}`;
  const text = [
    'Dzień dobry,',
    '',
    `Twój kod logowania do edycji strony ${siteName}: ${code}`,
    '',
    'Możesz też kliknąć ten link i potwierdzić logowanie na tym samym urządzeniu:',
    link,
    '',
    'Kod i link działają przez 30 minut.',
    'Jeśli to nie Ty prosisz o logowanie, zignoruj tę wiadomość. Nikt nie zaloguje się bez kodu.',
  ].join('\n');
  const html = `<!doctype html><html lang="pl"><body style="font-family:sans-serif;line-height:1.5">
<p>Dzień dobry,</p>
<p>Twój kod logowania do edycji strony ${escapeHtml(siteName)}:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:4px">${escapeHtml(code)}</p>
<p>Możesz też potwierdzić logowanie na tym samym urządzeniu: <a href="${escapeHtml(link)}">Potwierdź logowanie</a></p>
<p>Kod i link działają przez 30 minut.</p>
<p>Jeśli to nie Ty prosisz o logowanie, zignoruj tę wiadomość. Nikt nie zaloguje się bez kodu.</p>
</body></html>`;
  return { to, subject, text, html };
}

/**
 * Mail sender with an in-process queue. The HTTP request that starts a login only enqueues, so the
 * response time does not reveal whether a mail went out (that would leak who is an editor).
 * Without SMTP_URL (dev and tests) each mail goes to stdout and DATA_DIR/outbox.
 */
export function createMailer({ smtpUrl, mailFrom, dataDir, quiet = false }) {
  const transport = smtpUrl ? nodemailer.createTransport(smtpUrl) : null;
  const outbox = path.join(dataDir, 'outbox');
  let pending = Promise.resolve();
  let counter = 0;

  const deliver = async (message) => {
    if (transport) {
      await transport.sendMail({ from: mailFrom, ...message });
      return;
    }
    mkdirSync(outbox, { recursive: true });
    counter += 1;
    const file = path.join(outbox, `${Date.now()}-${String(counter).padStart(4, '0')}.txt`);
    const body = `To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`;
    writeFileSync(file, body);
    if (!quiet) process.stdout.write(`[mail] ${body}\n`);
  };

  return {
    send(message) {
      pending = pending
        .then(() => new Promise((resolve) => setImmediate(resolve)))
        .then(() => deliver(message))
        .catch((error) => {
          // The address is personal data; the error code is enough to debug SMTP.
          console.error(JSON.stringify({ event: 'mail_failed', code: error.code ?? 'unknown' }));
        });
    },
    /** Resolves when every queued mail was handled (tests and shutdown). */
    idle: () => pending,
    outbox,
  };
}
