import test, {afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {createAppServer} from '../server.mjs';
import handler from '../api/agent/mcp.js';

const TOKEN = 'test-mcp-token-24chars-okxx';
const GOOD = 'https://openscaffold-voice.vercel.app';
const EVIL = 'https://evil.example';
const saved = {MCP_TOKEN: process.env.MCP_TOKEN, MCP_CORS_ORIGINS: process.env.MCP_CORS_ORIGINS};
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

async function local(opts, fn) {
  const server = createAppServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/agent/mcp`, {redirect: 'manual', ...opts});
    const text = await res.text();
    return {status: res.status, get: (h) => res.headers.get(h), text};
  } finally {
    await new Promise((r) => server.close(r));
  }
}

function vercel({method = 'GET', headers = {}} = {}) {
  const h = {};
  const out = {status: 0, body: undefined};
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const res = {
    statusCode: 200,
    setHeader: (k, v) => { h[k.toLowerCase()] = String(v); },
    status(c) { this.statusCode = c; return this; },
    send(b) { out.body = b; },
    end(b) { out.body = b; },
  };
  handler({method, headers: lower}, res);
  return {status: res.statusCode, get: (k) => h[k.toLowerCase()] ?? null, text: out.body};
}

const bearer = {Authorization: `Bearer ${TOKEN}`};
const runners = {
  local: (o) => local(o),
  vercel: async (o) => vercel({method: o?.method, headers: o?.headers}),
};

for (const [name, run] of Object.entries(runners)) {
  const noStar = (r) => assert.notEqual(r.get('access-control-allow-origin'), '*');

  test(`${name}: no Authorization -> 401`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    const r = await run({});
    assert.equal(r.status, 401); noStar(r);
  });
  test(`${name}: bad token and wrong scheme -> 401`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    let r = await run({headers: {Authorization: 'Bearer wrong-token-wrong-token-xxxx'}});
    assert.equal(r.status, 401); noStar(r);
    r = await run({headers: {Authorization: `Basic ${TOKEN}`}});
    assert.equal(r.status, 401);
    r = await run({headers: {Cookie: `token=${TOKEN}`}});
    assert.equal(r.status, 401);
  });
  test(`${name}: valid token, no Origin -> 200 manifest`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    const r = await run({headers: bearer});
    assert.equal(r.status, 200); noStar(r);
    const j = JSON.parse(r.text);
    assert.equal(j.protocol, 'openscaffold-mcp/v1');
    assert.equal(j.service, '@openscaffold/voice');
  });
  test(`${name}: foreign Origin -> 403`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    const r = await run({headers: {...bearer, Origin: EVIL}});
    assert.equal(r.status, 403);
    assert.notEqual(r.get('access-control-allow-origin'), '*');
    assert.notEqual(r.get('access-control-allow-origin'), EVIL);
  });
  test(`${name}: allowed Origin -> 200 with reflected ACAO`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    const r = await run({headers: {...bearer, Origin: GOOD}});
    assert.equal(r.status, 200);
    assert.equal(r.get('access-control-allow-origin'), GOOD);
    assert.match(r.get('vary') || '', /Origin/);
  });
  test(`${name}: localhost origin allowed, lookalike rejected`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    let r = await run({headers: {...bearer, Origin: 'http://localhost:5173'}});
    assert.equal(r.status, 200);
    r = await run({headers: {...bearer, Origin: 'http://localhost.evil.example'}});
    assert.equal(r.status, 403);
  });
  test(`${name}: MCP_CORS_ORIGINS adds exact origins, ignores *`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    process.env.MCP_CORS_ORIGINS = ' ,*,https://extra.example';
    let r = await run({headers: {...bearer, Origin: 'https://extra.example'}});
    assert.equal(r.status, 200);
    assert.equal(r.get('access-control-allow-origin'), 'https://extra.example');
    r = await run({headers: {...bearer, Origin: '*'}});
    assert.equal(r.status, 403);
  });
  test(`${name}: OPTIONS allowed origin, no auth -> 204`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    const r = await run({method: 'OPTIONS', headers: {Origin: GOOD}});
    assert.equal(r.status, 204);
    assert.equal(r.get('access-control-allow-origin'), GOOD);
    assert.equal(r.get('access-control-allow-methods'), 'GET,HEAD,OPTIONS');
    assert.equal(r.get('access-control-allow-headers'), 'Content-Type,Authorization');
  });
  test(`${name}: OPTIONS foreign or missing origin -> 403`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    let r = await run({method: 'OPTIONS', headers: {Origin: EVIL}});
    assert.equal(r.status, 403); noStar(r);
    r = await run({method: 'OPTIONS'});
    assert.equal(r.status, 403);
  });
  test(`${name}: MCP_TOKEN unset or short -> 401`, async () => {
    delete process.env.MCP_TOKEN;
    let r = await run({headers: bearer});
    assert.equal(r.status, 401);
    r = await run({headers: {Authorization: 'Bearer '}});
    assert.equal(r.status, 401);
    process.env.MCP_TOKEN = 'short';
    r = await run({headers: {Authorization: 'Bearer short'}});
    assert.equal(r.status, 401);
    process.env.MCP_TOKEN = '';
    r = await run({headers: {Authorization: 'Bearer '}});
    assert.equal(r.status, 401);
  });
  test(`${name}: POST -> 405 after auth, 401 before`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    let r = await run({method: 'POST', headers: bearer, body: name === 'local' ? '{}' : undefined});
    assert.equal(r.status, 405);
    assert.equal(r.get('allow'), 'GET, HEAD, OPTIONS');
    r = await run({method: 'POST'});
    assert.equal(r.status, 401);
  });
  test(`${name}: HEAD authenticated -> 200, no body`, async () => {
    process.env.MCP_TOKEN = TOKEN;
    const r = await run({method: 'HEAD', headers: bearer});
    assert.equal(r.status, 200);
    assert.ok(!r.text);
  });
}
