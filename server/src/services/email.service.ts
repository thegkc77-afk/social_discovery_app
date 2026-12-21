import nodemailer, { Transporter } from 'nodemailer';
import { ENV } from '../config/env.js';

export interface EmailSendResult {
  sent: boolean;
  provider: 'gmail' | 'none';
  messageId?: string;
  reason?: string;
}

let cachedTransporter: Transporter | null = null;

// A hard ceiling for one OTP mail send. The login route must answer before the
// client gives up, so a DNS lookup or socket that never settles is reported as
// a delivery failure instead of leaving the request hanging.
const EMAIL_SEND_DEADLINE_MS = 9000;

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error('Email send deadline exceeded') as Error & { code?: string };
      error.code = 'EDEADLINE';
      reject(error);
    }, ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); }
    );
  });
}

function getEmailCredentials(): { user: string; pass: string } {
  const raw = (ENV.EMAIL_PASS || ENV.SMTP_PASS || '').trim();
  return {
    user: (ENV.EMAIL_USER || ENV.SMTP_USER || '').trim(),
    pass: /^[a-z]{4}( [a-z]{4}){3}$/i.test(raw) ? raw.replace(/ /g, '') : raw,
  };
}

/**
 * The From header for every mail VibeMatch sends. The address always comes from
 * configuration: the authenticated mailbox (EMAIL_USER) unless SMTP_FROM names
 * another one. The display name is always "VibeMatch", so a bare address in
 * SMTP_FROM cannot ship a login code that looks like it came from a person.
 */
const SENDER_NAME = 'VibeMatch';

export function getSenderAddress(): string {
  const { user } = getEmailCredentials();
  const configured = (ENV.SMTP_FROM || '').trim();
  if (!configured) return user;
  const bracketed = configured.match(/<([^>]+)>/);
  const address = (bracketed ? bracketed[1] : configured).trim();
  return address.includes('@') ? address : user;
}

export function getFromHeader(): string {
  return `"${SENDER_NAME}" <${getSenderAddress()}>`;
}

function safeSmtpFailure(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: string; responseCode?: number };
  if (code === 'EDEADLINE') return 'Mail server request timed out';
  if (code === 'EAUTH' || responseCode === 535) return 'Mail server rejected SMTP authentication (535)';
  if (code === 'ENOTFOUND' || code === 'EDNS' || code === 'EAI_AGAIN') return 'Could not resolve the mail server host';
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'ESOCKET') return 'Could not connect to the mail server';
  return 'Mail server request failed';
}

function acceptedRecipient(info: { accepted?: unknown }, recipient: string): boolean {
  return Array.isArray(info.accepted) &&
    info.accepted.some(address => typeof address === 'string' && address.toLowerCase() === recipient);
}

export function isEmailConfigured(): boolean {
  const { user, pass } = getEmailCredentials();
  return Boolean(user && pass);
}

export function getTransporter(): Transporter | null {
  if (cachedTransporter) return cachedTransporter;
  const { user, pass } = getEmailCredentials();
  if (!user || !pass) return null;

  // Host, port and TLS all come from configuration. The defaults are Gmail, so
  // an existing deployment behaves exactly as before; setting SMTP_HOST points
  // the same code at a relay that is reachable from the host.
  cachedTransporter = nodemailer.createTransport({
    host: ENV.SMTP_HOST,
    port: ENV.SMTP_PORT,
    secure: ENV.SMTP_SECURE,
    dnsTimeout: 5000,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    auth: {
      user,
      pass,
    },
  });

  return cachedTransporter;
}

export async function verifyEmailTransporter(): Promise<{ ok: boolean; error?: string }> {
  const transporter = getTransporter();
  if (!transporter) {
    return { ok: false, error: 'EMAIL_USER or EMAIL_PASS is not configured' };
  }
  try {
    await transporter.verify();
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: safeSmtpFailure(err) };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendEmailOtp(toEmail: string, otpCode: string): Promise<EmailSendResult> {
  const cleanEmail = toEmail?.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { sent: false, provider: 'none', reason: 'Invalid email address' };
  }

  const transporter = getTransporter();
  if (!transporter) {
    return { sent: false, provider: 'none', reason: 'Email credentials are not configured' };
  }

  const fromAddress = getFromHeader();
  const expiryMinutes = ENV.OTP_EXPIRY_MINUTES;
  // The code stays in the body only: a subject that carries it shows up on a
  // locked phone or a smartwatch before the person opens the email.
  const subject = 'Your VibeMatch verification code';

  const textBody = `VibeMatch - Verify Your Email

Your verification code is inside this email. If you did not ask for it, you can ignore this message.

Your 6-digit verification code is: ${otpCode}

This code expires in ${expiryMinutes} minutes.

Security Notice: Never share this code with anyone. If you did not request this verification code, you can safely ignore this email.

© ${new Date().getFullYear()} VibeMatch. All rights reserved.`;

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Verify Your Email - VibeMatch</title>
</head>
<body style="margin: 0; padding: 0; background-color: #FFF9FA; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #151922;">
  <!-- Preview text: clients that show a snippet take this line, which carries no code. -->
  <div style="display: none; font-size: 1px; line-height: 1px; max-height: 0; max-width: 0; opacity: 0; overflow: hidden; color: #FFF9FA;">Your verification code is inside this email. If you did not ask for it, you can ignore this message.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding: 32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 520px; background-color: #FFFFFF; border-radius: 20px; border: 1px solid #F3E5EA; overflow: hidden; box-shadow: 0 8px 24px rgba(245, 83, 122, 0.08);">
          <tr>
            <td style="background: linear-gradient(135deg, #FF2B38 0%, #F5537A 100%); padding: 28px 32px; text-align: center;">
              <h1 style="margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.5px; color: #FFFFFF;">VibeMatch</h1>
              <p style="margin: 6px 0 0 0; font-size: 13px; color: rgba(255, 255, 255, 0.9);">Hyperlocal Social Discovery</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px;">
              <h2 style="margin: 0 0 12px 0; font-size: 20px; font-weight: 700; color: #151922;">Verify your email address</h2>
              <p style="margin: 0 0 24px 0; font-size: 15px; line-height: 1.6; color: #475569;">
                Use the 6-digit verification code below to continue signing in to your VibeMatch account.
              </p>
              <div style="background-color: #FFF0F5; border: 1.5px dashed #F5537A; border-radius: 14px; padding: 22px 16px; text-align: center; margin: 0 0 24px 0;">
                <span style="font-size: 34px; font-weight: 800; letter-spacing: 8px; color: #151922; font-family: 'Courier New', Courier, monospace;">${escapeHtml(otpCode)}</span>
              </div>
              <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.5; color: #334155;">
                <strong>Expiration:</strong> This code expires in <strong>${expiryMinutes} minutes</strong> and can only be used once.
              </p>
              <div style="background-color: #F8FAFC; border-left: 4px solid #F5537A; border-radius: 6px; padding: 12px 16px;">
                <p style="margin: 0; font-size: 13px; line-height: 1.5; color: #64748B;">
                  <strong>Security Notice:</strong> VibeMatch will never ask for this code by phone or chat. If you did not request this email, please ignore it.
                </p>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding: 18px 32px; background-color: #FAFAFA; border-top: 1px solid #F1F5F9; text-align: center;">
              <p style="margin: 0; font-size: 12px; color: #94A3B8;">
                &copy; ${new Date().getFullYear()} VibeMatch. Sent securely for account verification.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  try {
    const info = await withDeadline(
      transporter.sendMail({
        from: fromAddress,
        to: cleanEmail,
        subject,
        text: textBody,
        html: htmlBody,
      }),
      EMAIL_SEND_DEADLINE_MS
    );
    if (!acceptedRecipient(info, cleanEmail)) {
      return { sent: false, provider: 'gmail', reason: 'Mail server did not accept recipient' };
    }
    return { sent: true, provider: 'gmail', messageId: info.messageId };
  } catch (error: unknown) {
    return { sent: false, provider: 'gmail', reason: safeSmtpFailure(error) };
  }
}

export async function sendWelcomeEmail(toEmail: string, displayName?: string): Promise<EmailSendResult> {
  const cleanEmail = toEmail?.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { sent: false, provider: 'none', reason: 'Invalid email address' };
  }
  const transporter = getTransporter();
  if (!transporter) {
    return { sent: false, provider: 'none', reason: 'Email credentials are not configured' };
  }

  const fromAddress = getFromHeader();
  const name = displayName?.trim() || 'User';

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: cleanEmail,
      subject: 'Welcome to VibeMatch',
      text: `Dear ${name},\n\nWelcome to VibeMatch! Your account is ready.\n\nBest regards,\nThe VibeMatch Team`,
      html: `<p>Dear ${escapeHtml(name)},</p><p>Welcome to <strong>VibeMatch</strong>! Your account is ready.</p><p>Best regards,<br>The VibeMatch Team</p>`,
    });
    if (!acceptedRecipient(info, cleanEmail)) {
      return { sent: false, provider: 'gmail', reason: 'Mail server did not accept recipient' };
    }
    return { sent: true, provider: 'gmail', messageId: info.messageId };
  } catch (error: unknown) {
    return { sent: false, provider: 'gmail', reason: safeSmtpFailure(error) };
  }
}


export async function sendAccountDeletionEmail(toEmail: string, confirmUrl: string): Promise<EmailSendResult> {
  const cleanEmail = toEmail?.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { sent: false, provider: 'none', reason: 'Invalid email address' };
  }
  const transporter = getTransporter();
  if (!transporter) {
    return { sent: false, provider: 'none', reason: 'SMTP credentials not configured' };
  }
  const fromAddress = getFromHeader();
  const safeUrl = escapeHtml(confirmUrl);

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: cleanEmail,
      subject: 'Confirm deletion of your VibeMatch account',
      text: `VibeMatch - Account deletion request

Someone asked to delete the VibeMatch account for this email address.
If that was you, open this link within 60 minutes to delete the account and its data:

${confirmUrl}

If you did not ask for this, ignore this email. Nothing has been deleted.

© ${new Date().getFullYear()} VibeMatch. All rights reserved.`,
      html: `<!DOCTYPE html><html lang="en"><body style="margin:0;padding:24px;background:#FFF6F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#241018;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#fff;border:1px solid #F3D7E1;border-radius:18px;">
      <tr><td style="padding:26px 28px;">
        <h1 style="margin:0 0 10px;font-size:22px;">Delete your VibeMatch account</h1>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#4B3440;">Someone asked to delete the VibeMatch account for this email address. If that was you, use the button below within 60 minutes.</p>
        <p style="margin:0 0 20px;"><a href="${safeUrl}" style="display:inline-block;background:#E8407F;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:12px;">Delete my account</a></p>
        <p style="margin:0 0 8px;font-size:13px;color:#6B5560;">If the button does not work, open this link:</p>
        <p style="margin:0 0 18px;font-size:13px;word-break:break-all;"><a href="${safeUrl}" style="color:#C2286A;">${safeUrl}</a></p>
        <p style="margin:0;font-size:13px;color:#6B5560;">If you did not ask for this, ignore this email. Nothing has been deleted.</p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`,
    });
    if (!acceptedRecipient(info, cleanEmail)) {
      return { sent: false, provider: 'gmail', reason: 'Mail server did not accept recipient' };
    }
    return { sent: true, provider: 'gmail', messageId: info.messageId };
  } catch (error: unknown) {
    return { sent: false, provider: 'gmail', reason: safeSmtpFailure(error) };
  }
}

export default getTransporter;
