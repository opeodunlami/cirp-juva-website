import { createHash, randomUUID } from 'node:crypto';
import { head, put } from '@vercel/blob';

const attempts = new Map();
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 8;

function json(response, status, body) {
  response.status(status);
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify(body));
}

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '').replace(/^00/, '');
  return `+${digits}`;
}

function cleanOneLine(value, maxLength) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function rateLimited(request) {
  const key = String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const current = attempts.get(key);
  if (!current || now - current.startedAt > WINDOW_MS) {
    attempts.set(key, { count: 1, startedAt: now });
    return false;
  }
  current.count += 1;
  return current.count > MAX_ATTEMPTS;
}

async function blobExists(pathname) {
  try {
    await head(pathname);
    return true;
  } catch (error) {
    if (error?.name === 'BlobNotFoundError' || error?.status === 404 || error?.statusCode === 404) return false;
    throw error;
  }
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return json(response, 405, { ok: false, code: 'method_not_allowed' });
  }

  const origin = request.headers.origin;
  const host = request.headers.host;
  if (origin) {
    try {
      if (new URL(origin).host !== host) return json(response, 403, { ok: false, code: 'origin_not_allowed' });
    } catch {
      return json(response, 403, { ok: false, code: 'origin_not_allowed' });
    }
  }

  if (Number(request.headers['content-length'] || 0) > 12_000) return json(response, 413, { ok: false, code: 'request_too_large' });
  if (rateLimited(request)) return json(response, 429, { ok: false, code: 'rate_limited' });
  let body;
  try {
    body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
  } catch {
    return json(response, 400, { ok: false, code: 'invalid_json' });
  }

  if (!body || typeof body !== 'object' || body.website) return json(response, 400, { ok: false, code: 'invalid_request' });

  const firstName = cleanOneLine(body.firstName, 80);
  const lastName = cleanOneLine(body.lastName, 80);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
  const phone = normalizePhone(body.phone).slice(0, 16);
  const restaurantName = cleanOneLine(body.restaurantName, 120);
  const restaurantLocation = cleanOneLine(body.restaurantLocation, 200);
  const additionalComment = String(body.additionalComment || '').trim().slice(0, 1000);
  const consent = body.consent === true;
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const validPhone = /^\+[1-9]\d{7,14}$/.test(phone);

  if (!firstName || !lastName || !validEmail || !validPhone || restaurantName.length < 2 || restaurantLocation.length < 2 || !consent) {
    return json(response, 422, { ok: false, code: 'validation_failed' });
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) return json(response, 503, { ok: false, code: 'storage_not_configured' });

  const emailHash = createHash('sha256').update(email).digest('hex');
  const pathname = `waitlist/${emailHash}.json`;

  try {
    if (await blobExists(pathname)) {
      return json(response, 200, { ok: true, status: 'already_joined', message: 'You’re already on the list.' });
    }

    const entry = {
      id: randomUUID(),
      firstName,
      lastName,
      email,
      phone,
      restaurantName,
      restaurantLocation,
      additionalComment,
      consent,
      source: String(body.source || 'cirp-juva-event-page').slice(0, 80),
      pageVersion: String(body.pageVersion || 'v2').slice(0, 20),
      idempotencyKey: String(body.idempotencyKey || randomUUID()).slice(0, 100),
      createdAt: new Date().toISOString()
    };

    try {
      await put(pathname, JSON.stringify(entry), {
        access: 'private',
        addRandomSuffix: false,
        contentType: 'application/json'
      });
    } catch (error) {
      if (await blobExists(pathname)) {
        return json(response, 200, { ok: true, status: 'already_joined', message: 'You’re already on the list.' });
      }
      throw error;
    }

    if (process.env.WAITLIST_NOTIFICATION_WEBHOOK) {
      await fetch(process.env.WAITLIST_NOTIFICATION_WEBHOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
        signal: AbortSignal.timeout(3000)
      }).catch(() => {});
    }

    return json(response, 201, { ok: true, status: 'created', message: 'You’re on the list.' });
  } catch {
    return json(response, 503, { ok: false, code: 'storage_unavailable' });
  }
}
