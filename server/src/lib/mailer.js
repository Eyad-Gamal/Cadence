import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderValue(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function extractAddress(mailbox) {
  const cleaned = sanitizeHeaderValue(mailbox);
  const match = cleaned.match(/<([^>]+)>/);
  const addr = (match ? match[1] : cleaned).trim();
  if (!addr || /[\s<>]/.test(addr)) {
    throw new Error('Invalid email address in SMTP envelope.');
  }
  return addr;
}

function wrapBase64(str) {
  const b64 = Buffer.from(str, 'utf8').toString('base64');
  return b64.match(/.{1,76}/g)?.join('\r\n') || '';
}

function dotStuff(message) {
  return message.replace(/\r?\n\./g, '\r\n..');
}

export function buildVerificationEmail({
  name,
  verifyUrl,
  from = 'Cadence Studio <noreply@cadence.app>',
}) {
  const safeName = String(name || 'there').trim();
  const safeFrom = sanitizeHeaderValue(from || 'Cadence Studio <noreply@cadence.app>');
  const safeUrl = String(verifyUrl || '').trim();
  const htmlName = escapeHtml(safeName);
  const htmlUrl = escapeHtml(safeUrl);
  const subject = 'Verify your email for Cadence Studio';

  const text = [
    `Hello ${safeName},`,
    '',
    'Welcome to Cadence Studio. Please confirm your email address to activate room hosting and account security features.',
    '',
    `Verify your email: ${safeUrl}`,
    '',
    'This verification link expires in 24 hours and can only be used once.',
    'If you did not create a Cadence Studio account, you can safely ignore this message.',
    '',
    '— Cadence Studio',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F6F3EC;color:#1C1917;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F6F3EC;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #DDD6C7;">
              <span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#D14D28;">Cadence Studio</span>
              <h1 style="margin:10px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.25;font-weight:600;color:#1C1917;">Confirm your studio email</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;background-color:#F6F3EC;">
              <p style="margin:0 0 16px 0;font-size:15px;line-height:1.65;color:#1C1917;">
                Hello ${htmlName},
              </p>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:1.65;color:#44403C;">
                Thank you for joining Cadence Studio. Please verify your email address below to confirm ownership of your account and enable creating encrypted collaboration rooms.
              </p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
                <tr>
                  <td style="border-radius:10px;background-color:#D14D28;">
                    <a href="${htmlUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-size:14px;font-weight:600;color:#F6F3EC;text-decoration:none;border-radius:10px;">
                      Verify Email Address
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px 0;font-size:12px;line-height:1.6;color:#57534E;">
                Or copy and paste this verification link into your browser:
              </p>
              <p style="margin:0 0 20px 0;padding:12px 14px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-radius:8px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:12px;line-height:1.5;word-break:break-all;color:#1C1917;">
                ${htmlUrl}
              </p>
              <p style="margin:0;font-size:12px;line-height:1.6;color:#78716C;">
                This single-use verification link expires in 24 hours. If you did not register for Cadence Studio, you can safely ignore this email.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#EFEAE0;border-top:1px solid #DDD6C7;font-size:12px;color:#78716C;">
              Cadence Studio · End-to-End Encrypted Spatial Video &amp; Collaboration
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    from: safeFrom,
    subject,
    html,
    text,
  };
}

export function buildAccountModerationEmail({
  name,
  action,
  reason = null,
  from = 'Cadence Studio <noreply@cadence.app>',
}) {
  const safeName = String(name || 'there').trim();
  const safeFrom = sanitizeHeaderValue(from || 'Cadence Studio <noreply@cadence.app>');
  const safeReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
  const htmlName = escapeHtml(safeName);
  const htmlReason = safeReason ? escapeHtml(safeReason) : null;

  let subject;
  let heading;
  let eyebrow;
  let accentColor;
  let leadCopy;
  let detailCopy;

  if (action === 'banned') {
    subject = 'Your Cadence Studio account has been suspended';
    eyebrow = 'Account Security Notice';
    heading = 'Your studio account was suspended';
    accentColor = '#D14D28';
    leadCopy =
      'An administrator has suspended your Cadence Studio account. Any active sessions have been signed out and room access is currently disabled.';
    detailCopy =
      'If you believe this was done in error, please reply to your studio administrator to request a review.';
  } else if (action === 'unbanned') {
    subject = 'Your Cadence Studio account has been reinstated';
    eyebrow = 'Account Restored';
    heading = 'Your studio account is active again';
    accentColor = '#3D6B59';
    leadCopy =
      'An administrator has lifted the suspension on your Cadence Studio account. You can sign back in and join or host encrypted rooms immediately.';
    detailCopy = 'Thank you for helping keep Cadence Studio safe and respectful for everyone.';
  } else {
    subject = 'Your Cadence Studio account has been removed';
    eyebrow = 'Account Removal Notice';
    heading = 'Your studio account has been deleted';
    accentColor = '#D14D28';
    leadCopy =
      'An administrator has permanently removed your Cadence Studio account along with your associated room records and uploaded files.';
    detailCopy =
      'If you need clarification or believe this occurred by mistake, please contact your studio administrator.';
  }

  const textLines = [
    `Hello ${safeName},`,
    '',
    leadCopy,
  ];
  if (safeReason) {
    textLines.push('', `Administrator note: ${safeReason}`);
  }
  textLines.push('', detailCopy, '', '— Cadence Studio');
  const text = textLines.join('\n');

  const reasonBlockHtml = htmlReason
    ? `<div style="margin:0 0 22px 0;padding:14px 16px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-left:3px solid ${accentColor};border-radius:8px;">
                <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#57534E;">Administrator Note</p>
                <p style="margin:0;font-size:14px;line-height:1.6;color:#1C1917;">${htmlReason}</p>
              </div>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F6F3EC;color:#1C1917;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F6F3EC;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #DDD6C7;">
              <span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${accentColor};">${escapeHtml(eyebrow)}</span>
              <h1 style="margin:10px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.25;font-weight:600;color:#1C1917;">${escapeHtml(heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;background-color:#F6F3EC;">
              <p style="margin:0 0 16px 0;font-size:15px;line-height:1.65;color:#1C1917;">Hello ${htmlName},</p>
              <p style="margin:0 0 22px 0;font-size:15px;line-height:1.65;color:#44403C;">${escapeHtml(leadCopy)}</p>
              ${reasonBlockHtml}
              <p style="margin:0;font-size:13px;line-height:1.6;color:#78716C;">${escapeHtml(detailCopy)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#EFEAE0;border-top:1px solid #DDD6C7;font-size:12px;color:#78716C;">
              Cadence Studio · End-to-End Encrypted Spatial Video &amp; Collaboration
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    from: safeFrom,
    subject,
    html,
    text,
  };
}

export function buildRoomInviteEmail({
  hostName,
  roomTitle,
  roomCode,
  inviteUrl,
  hasPassword = false,
  personalNote = null,
  from = 'Cadence Studio <noreply@cadence.app>',
}) {
  const safeHost = String(hostName || 'A Cadence host').trim();
  const safeTitle = String(roomTitle || 'Cadence Studio Room').trim();
  const safeCode = String(roomCode || '').trim().toUpperCase();
  const safeUrl = String(inviteUrl || '').trim();
  const safeNote =
    typeof personalNote === 'string' && personalNote.trim() ? personalNote.trim() : null;
  const safeFrom = sanitizeHeaderValue(from || 'Cadence Studio <noreply@cadence.app>');

  const subject = `${safeHost} invited you to "${safeTitle}" on Cadence`;

  const textLines = [
    `${safeHost} invited you to join an encrypted Cadence Studio room.`,
    '',
    `Room: ${safeTitle}`,
    `Room Code: ${safeCode}`,
    hasPassword
      ? 'Access: Password protected (ask the host for the room password if you do not have it yet).'
      : 'Access: Direct room entry',
  ];
  if (safeNote) {
    textLines.push('', `Note from ${safeHost}:`, `"${safeNote}"`);
  }
  textLines.push(
    '',
    `Join Studio Room: ${safeUrl}`,
    '',
    'No downloads required — open the link in any modern desktop or mobile browser.',
    '',
    '— Cadence Studio'
  );
  const text = textLines.join('\n');

  const htmlHost = escapeHtml(safeHost);
  const htmlTitle = escapeHtml(safeTitle);
  const htmlCode = escapeHtml(safeCode);
  const htmlUrl = escapeHtml(safeUrl);
  const htmlNote = safeNote ? escapeHtml(safeNote) : null;

  const noteBlockHtml = htmlNote
    ? `<div style="margin:0 0 22px 0;padding:14px 16px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-left:3px solid #D14D28;border-radius:8px;">
                <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#57534E;">Note from ${htmlHost}</p>
                <p style="margin:0;font-size:14px;line-height:1.6;color:#1C1917;">&ldquo;${htmlNote}&rdquo;</p>
              </div>`
    : '';

  const passwordBadgeHtml = hasPassword
    ? `<span style="display:inline-block;margin-left:8px;padding:4px 10px;border-radius:999px;background-color:#F6E5DF;border:1px solid #E5B9AB;font-size:11px;font-weight:600;color:#9A3412;">Password Protected</span>`
    : `<span style="display:inline-block;margin-left:8px;padding:4px 10px;border-radius:999px;background-color:#E4EFEA;border:1px solid #BDD7CC;font-size:11px;font-weight:600;color:#2D5244;">Open Room Link</span>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F6F3EC;color:#1C1917;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F6F3EC;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #DDD6C7;">
              <span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#D14D28;">Cadence Studio Invitation</span>
              <h1 style="margin:10px 0 0 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.25;font-weight:600;color:#1C1917;">${htmlTitle}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;background-color:#F6F3EC;">
              <p style="margin:0 0 18px 0;font-size:15px;line-height:1.65;color:#44403C;">
                <strong style="color:#1C1917;">${htmlHost}</strong> invited you to join a live encrypted video, screen-share, and whiteboard session on Cadence Studio.
              </p>
              <div style="margin:0 0 22px 0;padding:14px 16px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-radius:10px;">
                <span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#78716C;vertical-align:middle;">Room Code</span>
                <div style="margin-top:6px;">
                  <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:#1C1917;color:#F6F3EC;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:14px;font-weight:600;letter-spacing:0.1em;">${htmlCode}</span>
                  ${passwordBadgeHtml}
                </div>
              </div>
              ${noteBlockHtml}
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
                <tr>
                  <td style="border-radius:10px;background-color:#D14D28;">
                    <a href="${htmlUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;font-size:14px;font-weight:600;color:#F6F3EC;text-decoration:none;border-radius:10px;">
                      Join Studio Room
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px 0;font-size:12px;line-height:1.6;color:#57534E;">
                Or copy and paste this room link into your browser:
              </p>
              <p style="margin:0 0 20px 0;padding:12px 14px;background-color:#EFEAE0;border:1px solid #DDD6C7;border-radius:8px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:12px;line-height:1.5;word-break:break-all;color:#1C1917;">
                ${htmlUrl}
              </p>
              <p style="margin:0;font-size:12px;line-height:1.6;color:#78716C;">
                Direct peer-to-peer WebRTC media with DTLS/SRTP encryption and AES-256-GCM chat. No app download required.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#EFEAE0;border-top:1px solid #DDD6C7;font-size:12px;color:#78716C;">
              Cadence Studio · End-to-End Encrypted Spatial Video &amp; Collaboration
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    from: safeFrom,
    subject,
    html,
    text,
  };
}

class SmtpSocketSession {
  constructor(socket) {
    this.socket = socket;
    this.buffer = '';
    this.closed = false;
    this.waiter = null;

    socket.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      this._tryResolve();
    });
    socket.on('error', (err) => {
      if (this.waiter) {
        const { reject } = this.waiter;
        this.waiter = null;
        reject(err);
      }
    });
    socket.on('close', () => {
      this.closed = true;
      if (this.waiter) {
        const { reject } = this.waiter;
        this.waiter = null;
        reject(new Error('SMTP connection closed unexpectedly.'));
      }
    });
  }

  _tryResolve() {
    if (!this.waiter) return;
    const lines = this.buffer.split(/\r?\n/);
    // Keep incomplete trailing line in buffer
    const completeCount = lines.length - 1;
    if (completeCount <= 0) return;

    const collected = [];
    for (let i = 0; i < completeCount; i += 1) {
      const line = lines[i];
      if (!line) continue;
      collected.push(line);
      // Multi-line SMTP reply continues with NNN-, ends with NNN<space>
      if (/^\d{3}(?:\s|$)/.test(line)) {
        // Slice precisely up to the end of line i
        let cutIdx = 0;
        for (let j = 0; j <= i; j += 1) {
          const nextNl = this.buffer.indexOf('\n', cutIdx);
          cutIdx = nextNl === -1 ? this.buffer.length : nextNl + 1;
        }
        this.buffer = this.buffer.slice(cutIdx);
        const code = Number(line.slice(0, 3));
        const { resolve } = this.waiter;
        this.waiter = null;
        resolve({ code, lines: collected, raw: collected.join('\n') });
        return;
      }
    }
  }

  readResponse() {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error('SMTP connection is closed.'));
        return;
      }
      this.waiter = { resolve, reject };
      this._tryResolve();
    });
  }

  async command(line, expectedCodes) {
    if (line !== null) {
      this.socket.write(`${line}\r\n`);
    }
    const res = await this.readResponse();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP error ${res.code}: ${res.raw}`);
    }
    return res;
  }

  upgradeToTls(host) {
    return new Promise((resolve, reject) => {
      const prevSocket = this.socket;
      prevSocket.removeAllListeners('data');
      prevSocket.removeAllListeners('error');
      prevSocket.removeAllListeners('close');

      const tlsSocket = tls.connect(
        {
          socket: prevSocket,
          servername: host,
          rejectUnauthorized: true,
        },
        () => {
          resolve(new SmtpSocketSession(tlsSocket));
        }
      );
      tlsSocket.setTimeout(10_000, () => {
        tlsSocket.destroy(new Error('SMTP TLS handshake timed out.'));
      });
      tlsSocket.once('error', reject);
    });
  }
}

function connectRawSmtp({ host, port, secure }) {
  return new Promise((resolve, reject) => {
    const onConnect = (socket) => {
      socket.setTimeout(10_000, () => {
        socket.destroy(new Error('SMTP socket timed out.'));
      });
      resolve(new SmtpSocketSession(socket));
    };

    const socket = secure
      ? tls.connect({ host, port, servername: host, rejectUnauthorized: true }, () => onConnect(socket))
      : net.connect({ host, port }, () => onConnect(socket));

    socket.setTimeout(10_000, () => {
      socket.destroy(new Error('SMTP connection timed out.'));
    });
    socket.once('error', reject);
  });
}

function buildMimePayload({ from, to, subject, text, html }) {
  const boundary = `cadence-${crypto.randomBytes(12).toString('hex')}`;
  const messageId = `<${crypto.randomUUID()}@cadence.app>`;
  const headers = [
    `From: ${sanitizeHeaderValue(from)}`,
    `To: ${sanitizeHeaderValue(to)}`,
    `Subject: ${sanitizeHeaderValue(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const parts = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(text),
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(html),
    `--${boundary}--`,
  ];

  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n`;
}

async function sendViaBuiltInSmtp(config, mail) {
  let session = await connectRawSmtp({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
  });

  try {
    await session.command(null, [220]);
    const ehloName = 'cadence.local';
    let ehloRes = await session.command(`EHLO ${ehloName}`, [250]);

    const supportsStartTls = ehloRes.lines.some((l) => /STARTTLS/i.test(l));
    if (!config.smtpSecure && supportsStartTls) {
      await session.command('STARTTLS', [220]);
      session = await session.upgradeToTls(config.smtpHost);
      ehloRes = await session.command(`EHLO ${ehloName}`, [250]);
    }

    if (config.smtpUser && config.smtpPass) {
      const authCaps = ehloRes.lines.find((l) => /AUTH/i.test(l)) || '';
      if (/PLAIN/i.test(authCaps) || !/LOGIN/i.test(authCaps)) {
        const token = Buffer.from(`\0${config.smtpUser}\0${config.smtpPass}`, 'utf8').toString('base64');
        await session.command(`AUTH PLAIN ${token}`, [235]);
      } else {
        await session.command('AUTH LOGIN', [334]);
        await session.command(Buffer.from(config.smtpUser, 'utf8').toString('base64'), [334]);
        await session.command(Buffer.from(config.smtpPass, 'utf8').toString('base64'), [235]);
      }
    }

    const envelopeFrom = extractAddress(mail.from || config.smtpFrom);
    const envelopeTo = extractAddress(mail.to);

    await session.command(`MAIL FROM:<${envelopeFrom}>`, [250]);
    await session.command(`RCPT TO:<${envelopeTo}>`, [250, 251]);
    await session.command('DATA', [354]);

    const mime = buildMimePayload({
      from: mail.from || config.smtpFrom,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
    const stuffed = dotStuff(mime);
    session.socket.write(`${stuffed}\r\n.\r\n`);
    const dataRes = await session.readResponse();
    if (dataRes.code !== 250) {
      throw new Error(`SMTP DATA rejected with ${dataRes.code}: ${dataRes.raw}`);
    }

    try {
      await session.command('QUIT', [221]);
    } catch {
      // Ignore post-delivery QUIT errors
    }
  } finally {
    try {
      session.socket.end();
    } catch {
      // ignore
    }
  }
}

export function createMailer(config, overrideTransport = null) {
  if (overrideTransport) {
    return {
      isConfigured: true,
      async sendMail(mail) {
        if (typeof overrideTransport === 'function') {
          return overrideTransport(mail);
        }
        if (typeof overrideTransport.sendMail === 'function') {
          return overrideTransport.sendMail(mail);
        }
        throw new Error('Invalid mailerTransport override.');
      },
    };
  }

  if (!config.smtpHost) {
    return {
      isConfigured: false,
      async sendMail() {
        const err = new Error('SMTP delivery is not configured.');
        err.code = 'SMTP_NOT_CONFIGURED';
        throw err;
      },
    };
  }

  return {
    isConfigured: true,
    async sendMail(mail) {
      return sendViaBuiltInSmtp(config, mail);
    },
  };
}
