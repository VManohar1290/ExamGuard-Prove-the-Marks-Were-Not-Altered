import nodemailer from 'nodemailer';
import type { SmtpStatus } from '../shared/types.js';

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local[0] : `${local.slice(0, 2)}***`;
  return `${visible}@${domain}`;
}

function normalizeSmtpHost(rawHost?: string): string {
  const cleaned = (rawHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!cleaned || cleaned === 'gmail.com' || cleaned === 'www.gmail.com' || cleaned === 'mail.google.com') {
    return 'smtp.gmail.com';
  }
  return cleaned;
}

export function getSmtpStatus(): SmtpStatus {
  const host = normalizeSmtpHost(process.env.SMTP_HOST);
  const port = process.env.SMTP_PORT?.trim() || '465';
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';
  const fromName = process.env.SMTP_FROM_NAME?.trim() || 'BMS Examination Cell';
  const configured = Boolean(user && pass);
  return {
    configured,
    host,
    port,
    fromName,
    maskedUser: configured ? maskEmail(user) : null,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createTransporter(status: SmtpStatus) {
  const port = Number(status.port) || 465;
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.trim();
  return {
    user,
    transporter: nodemailer.createTransport({
      host: status.host,
      port,
      secure: port === 465,
      requireTLS: port === 587,
      auth: { user, pass },
    }),
  };
}

export async function sendPasswordResetEmail(options: {
  to: string;
  recipientName: string;
  resetUrl: string;
  expiresMinutes: number;
}): Promise<{ delivered: boolean; via: 'smtp' | 'preview'; error?: string }> {
  const status = getSmtpStatus();
  if (!status.configured) {
    return { delivered: false, via: 'preview' };
  }

  try {
    const { user, transporter } = createTransporter(status);
    const safeNameText = options.recipientName.replace(/[\r\n<>]/g, '');
    const safeNameHtml = escapeHtml(safeNameText);
    const safeFromName = status.fromName.replace(/["\r\n<>]/g, '');
    const safeFromNameHtml = escapeHtml(safeFromName);
    const safeUrlHtml = escapeHtml(options.resetUrl);

    await transporter.sendMail({
      from: `"${safeFromName}" <${user}>`,
      to: options.to,
      subject: 'Password Reset Request — BMS Marks Management System',
      text: [
        `Hello ${safeNameText},`,
        '',
        'We received a request to reset your password for BMS – Secure Student Marks Management System.',
        `Reset Link (expires in ${options.expiresMinutes} minutes, single-use):`,
        options.resetUrl,
        '',
        'If you did not request this reset, you can safely ignore this email.',
      ].join('\n'),
      html: `
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; color: #0B1F3A; max-width: 560px; margin: 0 auto; border: 1px solid #DDE3EC; border-radius: 8px; padding: 28px;">
          <h2 style="margin: 0 0 8px; font-size: 20px; color: #0B1F3A;">BMS Password Reset</h2>
          <p style="margin: 0 0 18px; color: #55657A; font-size: 14px;">Hello ${safeNameHtml},</p>
          <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6;">
            Use the button below to set a new password for your account. This link expires in <strong>${options.expiresMinutes} minutes</strong> and can only be used once.
          </p>
          <a href="${safeUrlHtml}" style="display: inline-block; background: #0B1F3A; color: #FFFFFF; text-decoration: none; padding: 12px 22px; border-radius: 6px; font-weight: 600; font-size: 14px;">
            Reset Password
          </a>
          <p style="margin: 24px 0 0; font-size: 12px; color: #55657A;">
            Sent by ${safeFromNameHtml} · If you didn't request this email, please ignore it.
          </p>
        </div>
      `,
    });

    return { delivered: true, via: 'smtp' };
  } catch (err) {
    return {
      delivered: false,
      via: 'preview',
      error: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}

export async function sendSmtpTestEmail(options: {
  to: string;
  recipientName: string;
}): Promise<{ delivered: boolean; error?: string }> {
  const status = getSmtpStatus();
  if (!status.configured) {
    return { delivered: false, error: 'SMTP credentials are not configured.' };
  }

  try {
    const { user, transporter } = createTransporter(status);
    const safeNameText = options.recipientName.replace(/[\r\n<>]/g, '');
    const safeNameHtml = escapeHtml(safeNameText);
    const safeFromName = status.fromName.replace(/["\r\n<>]/g, '');
    const safeFromNameHtml = escapeHtml(safeFromName);

    await transporter.sendMail({
      from: `"${safeFromName}" <${user}>`,
      to: options.to,
      subject: 'SMTP Connection Verified — BMS Marks Management System',
      text: [
        `Hello ${safeNameText},`,
        '',
        'Your SMTP email provider is connected and working properly for BMS – Secure Student Marks Management System.',
        `Host: ${status.host}:${status.port}`,
        `Sender: ${safeFromName}`,
        '',
        'Password reset links will now be delivered through this mailbox.',
      ].join('\n'),
      html: `
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; color: #0B1F3A; max-width: 560px; margin: 0 auto; border: 1px solid #DDE3EC; border-radius: 8px; padding: 28px;">
          <h2 style="margin: 0 0 8px; font-size: 20px; color: #0B1F3A;">SMTP Connection Verified</h2>
          <p style="margin: 0 0 16px; color: #55657A; font-size: 14px;">Hello ${safeNameHtml},</p>
          <p style="margin: 0 0 18px; font-size: 14px; line-height: 1.6;">
            Your email provider (<strong>${escapeHtml(status.host)}:${escapeHtml(status.port)}</strong>) is properly configured and ready to deliver password reset emails.
          </p>
          <p style="margin: 24px 0 0; font-size: 12px; color: #55657A;">
            Sent by ${safeFromNameHtml}
          </p>
        </div>
      `,
    });

    return { delivered: true };
  } catch (err) {
    return {
      delivered: false,
      error: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}

export async function sendOtpEmail(options: {
  to: string;
  recipientName: string;
  otpCode: string;
  purpose: 'login' | 'reset';
  expiresMinutes: number;
  roleLabel?: string;
}): Promise<{ delivered: boolean; via: 'smtp' | 'preview'; error?: string }> {
  const status = getSmtpStatus();
  if (!status.configured) {
    return { delivered: false, via: 'preview' };
  }

  try {
    const { user, transporter } = createTransporter(status);
    const safeNameText = options.recipientName.replace(/[\r\n<>]/g, '');
    const safeNameHtml = escapeHtml(safeNameText);
    const safeFromName = status.fromName.replace(/["\r\n<>]/g, '');
    const safeFromNameHtml = escapeHtml(safeFromName);
    const safeOtp = escapeHtml(options.otpCode);
    const safeRole = escapeHtml(options.roleLabel || 'Portal');

    const isLogin = options.purpose === 'login';
    const subject = isLogin
      ? `${options.otpCode} is your ${safeRole} Login OTP — BMS`
      : `${options.otpCode} is your Password Reset OTP — BMS`;
    const heading = isLogin ? `${safeRole} Sign-In Verification` : 'Password Reset Verification';
    const lead = isLogin
      ? `Use the 6-digit one-time password below to complete your sign-in to the <strong>${safeRole}</strong> portal.`
      : 'Use the 6-digit one-time password below to reset your password.';

    await transporter.sendMail({
      from: `"${safeFromName}" <${user}>`,
      to: options.to,
      subject,
      text: [
        `Hello ${safeNameText},`,
        '',
        isLogin
          ? `Your 6-digit OTP to sign in to the ${options.roleLabel || 'BMS'} portal is: ${options.otpCode}`
          : `Your 6-digit OTP to reset your BMS password is: ${options.otpCode}`,
        `This code expires in ${options.expiresMinutes} minutes and can only be used once.`,
        '',
        'If you did not request this code, please ignore this email and secure your account.',
      ].join('\n'),
      html: `
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; color: #0F2140; max-width: 560px; margin: 0 auto; border: 1px solid #E5DCCB; border-top: 4px solid #B8923A; border-radius: 4px; padding: 28px; background: #FFFFFF;">
          <h2 style="margin: 0 0 8px; font-size: 20px; color: #0F2140; font-family: Georgia, serif;">${heading}</h2>
          <p style="margin: 0 0 16px; color: #5A6475; font-size: 14px;">Hello ${safeNameHtml},</p>
          <p style="margin: 0 0 22px; font-size: 14px; line-height: 1.6; color: #334155;">
            ${lead} This OTP expires in <strong>${options.expiresMinutes} minutes</strong> and can only be used once.
          </p>
          <div style="text-align: center; background: #FAF7F2; border: 1px solid #E5DCCB; border-radius: 4px; padding: 18px; margin-bottom: 22px;">
            <span style="font-family: 'Courier New', monospace; font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #0F2140;">${safeOtp}</span>
          </div>
          <p style="margin: 0; font-size: 12px; color: #5A6475; line-height: 1.5;">
            Sent by ${safeFromNameHtml} · Do not share this OTP with anyone. If you did not request this, you can safely ignore this email.
          </p>
        </div>
      `,
    });

    return { delivered: true, via: 'smtp' };
  } catch (err) {
    return {
      delivered: false,
      via: 'preview',
      error: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}
