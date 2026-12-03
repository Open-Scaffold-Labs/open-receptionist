import {createHash, timingSafeEqual} from 'node:crypto';

const DEFAULT_ORIGIN = 'https://openscaffold-voice.vercel.app';
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const MIN_TOKEN_LENGTH = 24;
const ALLOW = 'GET, HEAD, OPTIONS';

function extraOrigins() {
  return String(process.env.MCP_CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s !== '*');
}

export function isAllowedOrigin(origin) {
  if (typeof origin !== 'string' || !origin || origin === '*') return false;
  return origin === DEFAULT_ORIGIN || LOCAL_ORIGIN.test(origin) || extraOrigins().includes(origin);
}

const sha256 = (s) => createHash('sha256').update(s).digest();

// Fail closed: unset, empty, or short MCP_TOKEN never authenticates.
export function hasValidBearer(req) {
  const expected = process.env.MCP_TOKEN;
  const header = req.headers && req.headers.authorization;
  if (typeof expected !== 'string' || expected.length < MIN_TOKEN_LENGTH) return false;
  if (typeof header !== 'string') return false;
  const m = /^Bearer (.+)$/.exec(header);
  if (!m) return false;
  return timingSafeEqual(sha256(m[1]), sha256(expected));
}

function send(res, status, headers, body) {
  res.statusCode = status;
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  if (body === undefined) res.end();
  else res.end(body);
}

/**
 * Gate for GET /api/agent/mcp. Order: origin, OPTIONS, auth, method.
 * Returns true when the response has been fully sent; false when the caller
 * should send the manifest (authenticated GET or HEAD).
 */
export function guardMcpManifest(req, res) {
  const origin = req.headers && req.headers.origin;
  const hasOrigin = origin !== undefined;
  const allowed = hasOrigin && isAllowedOrigin(origin);

  if (hasOrigin && !allowed) {
    send(res, 403, {'Vary': 'Origin', 'Content-Type': 'text/plain; charset=utf-8'}, 'Forbidden');
    return true;
  }
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  if (req.method === 'OPTIONS') {
    if (!allowed) {
      send(res, 403, {'Vary': 'Origin', 'Content-Type': 'text/plain; charset=utf-8'}, 'Forbidden');
      return true;
    }
    send(res, 204, {
      'Access-Control-Allow-Methods': 'GET,HEAD,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Max-Age': '600',
    });
    return true;
  }

  if (!hasValidBearer(req)) {
    send(res, 401, {'WWW-Authenticate': 'Bearer', 'Content-Type': 'text/plain; charset=utf-8'}, 'Unauthorized');
    return true;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, {'Allow': ALLOW, 'Content-Type': 'text/plain; charset=utf-8'}, 'Method not allowed');
    return true;
  }
  return false;
}
