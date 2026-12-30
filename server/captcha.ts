import crypto from 'node:crypto';

const CAPTCHA_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

interface CaptchaEntry {
  answer: string;
  expiresAt: number;
}

const captchaStore = new Map<string, CaptchaEntry>();

function pruneCaptchas() {
  const now = Date.now();
  for (const [id, entry] of captchaStore.entries()) {
    if (entry.expiresAt < now) captchaStore.delete(id);
  }
}

function randomInt(min: number, max: number): number {
  return crypto.randomInt(min, max + 1);
}

export function createImageCaptcha(): { captchaId: string; imageDataUrl: string; length: number } {
  pruneCaptchas();
  let code = '';
  for (let i = 0; i < 5; i += 1) {
    code += CAPTCHA_CHARS[crypto.randomInt(0, CAPTCHA_CHARS.length)];
  }

  const captchaId = crypto.randomBytes(12).toString('hex');
  captchaStore.set(captchaId, {
    answer: code.toLowerCase(),
    expiresAt: Date.now() + 5 * 60 * 1000,
  });

  const width = 156;
  const height = 46;

  // Subtle intersecting noise lines
  const lines: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const x1 = randomInt(2, 30);
    const y1 = randomInt(4, height - 4);
    const x2 = randomInt(width - 30, width - 2);
    const y2 = randomInt(4, height - 4);
    const stroke = i % 2 === 0 ? '#94A3B8' : '#64748B';
    const opacity = (randomInt(35, 65) / 100).toFixed(2);
    lines.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1" opacity="${opacity}" />`
    );
  }

  // Subtle speckles
  const dots: string[] = [];
  for (let i = 0; i < 28; i += 1) {
    const cx = randomInt(4, width - 4);
    const cy = randomInt(4, height - 4);
    const r = (randomInt(7, 14) / 10).toFixed(1);
    dots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#64748B" opacity="0.45" />`);
  }

  // Individual slightly rotated characters (no HTML/script possible — fixed charset)
  const chars = code.split('').map((ch, idx) => {
    const x = 18 + idx * 27 + randomInt(-2, 2);
    const y = 31 + randomInt(-3, 3);
    const rot = randomInt(-14, 14);
    const fontSize = randomInt(22, 26);
    const color = idx % 2 === 0 ? '#1E293B' : '#334155';
    return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" font-family="Georgia, 'Times New Roman', serif" font-size="${fontSize}" font-weight="600" fill="${color}" letter-spacing="1">${ch}</text>`;
  });

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#FAF8F5" rx="3" />`,
    ...dots,
    ...lines,
    ...chars,
    `</svg>`,
  ].join('');

  const imageDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  return { captchaId, imageDataUrl, length: 5 };
}

export function verifyImageCaptcha(captchaId?: string, captchaAnswer?: string): boolean {
  pruneCaptchas();
  if (!captchaId || !captchaAnswer) return false;
  const entry = captchaStore.get(captchaId);
  if (!entry) return false;
  captchaStore.delete(captchaId); // Single-use enforcement
  return entry.answer === captchaAnswer.trim().toLowerCase() && entry.expiresAt >= Date.now();
}
