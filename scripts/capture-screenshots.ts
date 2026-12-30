/**
 * Regenerates the screenshots used in the README.
 *
 *   npm run docs:screenshots
 *
 * Starts a throw-away API server (temp data dir), a small mock shop with form login and a mock
 * OpenAI-compatible LLM, runs a manual test and an AI prompt test against them, then captures
 * the UI with Playwright into docs/screenshots/. Your real data/ folder is never touched.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chromium } from 'playwright';

const APP_PORT = Number(process.env.SHOT_API_PORT || 4191);
const TARGET_PORT = Number(process.env.SHOT_TARGET_PORT || 4630);
const LLM_PORT = Number(process.env.SHOT_LLM_PORT || 4631);
const API = `http://127.0.0.1:${APP_PORT}/api`;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const TARGET = `http://127.0.0.1:${TARGET_PORT}`;
const OUT_DIR = path.resolve(process.cwd(), 'docs/screenshots');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-tester-shots-'));
const LLM_KEY = 'sk-demo-key-for-readme-screenshots';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/* ------------------------------------------------------------------ */
/* Tiny API helper                                                     */
/* ------------------------------------------------------------------ */
async function api<T = any>(method: string, p: string, body?: unknown): Promise<T> {
  const res = await fetch(API + p, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (res.status >= 400) throw new Error(`${method} ${p} → ${res.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}
async function waitRun(runId: string, timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const run = await api('GET', `/runs/${runId}`);
    if (!['queued', 'running'].includes(run.status)) return run;
    await wait(200);
  }
  throw new Error('Timed out waiting for run');
}

/* ------------------------------------------------------------------ */
/* Mock shop: form login → products → cart with promo code             */
/* ------------------------------------------------------------------ */
interface CartItem { name: string; price: number; glyph: string; tint: string }
const PRODUCTS: CartItem[] = [
  { name: 'Trail Runner Pro', price: 120, glyph: '👟', tint: '#dbe9df' },
  { name: 'Canvas Daypack', price: 64, glyph: '🎒', tint: '#f3e3cc' },
  { name: 'Insulated Bottle', price: 28, glyph: '🧴', tint: '#dde8f2' },
];
interface Session { cart: string[]; promo: string }
const sessions = new Map<string, Session>();
let sidCounter = 0;

const SHOP_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; color: #1c2a24; background: #f6f3ec; -webkit-font-smoothing: antialiased; }
  a { color: inherit; text-decoration: none; }
  .topbar { background: #fff; border-bottom: 1px solid #e7e1d4; }
  .topbar-inner { max-width: 1120px; margin: 0 auto; padding: 0 32px; height: 70px; display: flex; align-items: center; gap: 22px; }
  .brand { display: flex; align-items: center; gap: 10px; font-family: Georgia, 'Times New Roman', serif; font-size: 22px; font-weight: 700; color: #173f31; }
  .brand-mark { width: 34px; height: 34px; border-radius: 10px; background: #1f513f; color: #f6f3ec; display: grid; place-items: center; font-size: 19px; }
  .search { flex: 1; max-width: 340px; }
  .search input { width: 100%; padding: 10px 14px; border-radius: 10px; border: 1px solid #ddd6c6; background: #fbfaf6; font: inherit; font-size: 14px; }
  .nav { margin-left: auto; display: flex; align-items: center; gap: 6px; font-size: 14px; }
  .nav a { padding: 9px 13px; border-radius: 9px; color: #33473e; }
  .cart-link { background: #1f513f; color: #fff !important; display: inline-flex; align-items: center; gap: 8px; font-weight: 600; }
  .cart-count { background: #f2b45c; color: #3b2a0c; border-radius: 999px; min-width: 20px; height: 20px; display: inline-grid; place-items: center; font-size: 12px; font-weight: 700; padding: 0 5px; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 34px 32px 60px; }
  h1 { font-family: Georgia, 'Times New Roman', serif; font-size: 34px; margin: 0 0 6px; color: #173f31; letter-spacing: -0.01em; }
  .lead { color: #5c6b62; margin: 0 0 26px; font-size: 15px; }
  .hero { display: flex; align-items: center; gap: 30px; background: linear-gradient(120deg, #1f513f, #2c6b55); color: #f3efe3; border-radius: 20px; padding: 34px 38px; margin-bottom: 34px; }
  .hero .eyebrow { font-size: 12px; letter-spacing: 0.14em; color: #f2c784; font-weight: 700; }
  .hero h1 { color: #fff; font-size: 36px; margin: 8px 0 8px; }
  .hero p { margin: 0; color: #d6e3da; font-size: 15px; max-width: 540px; }
  .hero-art { margin-left: auto; width: 112px; height: 112px; border-radius: 50%; background: rgba(255,255,255,0.12); display: grid; place-items: center; font-size: 56px; flex: 0 0 112px; }
  .section-title { font-size: 13px; text-transform: uppercase; letter-spacing: 0.12em; color: #7a857d; margin: 0 0 16px; }
  .notice { background: #e8f3ec; border: 1px solid #bcdcc8; color: #1f513f; padding: 12px 16px; border-radius: 12px; margin-bottom: 22px; font-size: 14px; font-weight: 600; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }
  .product { background: #fff; border: 1px solid #e7e1d4; border-radius: 18px; overflow: hidden; display: flex; flex-direction: column; }
  .thumb { height: 168px; display: grid; place-items: center; font-size: 72px; }
  .p-body { padding: 18px 20px 20px; display: flex; flex-direction: column; gap: 8px; flex: 1; }
  .p-top { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; }
  .p-top h3 { margin: 0; font-size: 17px; color: #173f31; }
  .price { font-weight: 700; color: #1f513f; font-size: 16px; }
  .p-desc { margin: 0 0 8px; color: #66736b; font-size: 13.5px; line-height: 1.5; flex: 1; }
  .add, .promo button { appearance: none; border: 0; background: #1f513f; color: #fff; font: inherit; font-weight: 650; font-size: 14px; padding: 11px 16px; border-radius: 11px; cursor: pointer; }
  .add:hover, .promo button:hover { background: #163e30; }
  .cart-grid { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 24px; align-items: start; }
  .card { background: #fff; border: 1px solid #e7e1d4; border-radius: 18px; padding: 24px; }
  .item { display: flex; align-items: center; gap: 16px; padding: 14px 0; border-bottom: 1px solid #eee8dc; }
  .item:last-child { border-bottom: 0; }
  .item-thumb { width: 62px; height: 62px; border-radius: 12px; display: grid; place-items: center; font-size: 30px; flex: 0 0 62px; }
  .item-name { font-weight: 650; color: #173f31; }
  .item-meta { color: #74817a; font-size: 13px; margin-top: 2px; }
  .item-price { margin-left: auto; font-weight: 700; color: #173f31; }
  .summary h2 { font-family: Georgia, serif; font-size: 22px; margin: 0 0 14px; color: #173f31; }
  .promo { display: flex; flex-direction: column; gap: 7px; padding-bottom: 18px; margin-bottom: 16px; border-bottom: 1px solid #eee8dc; }
  .promo label { font-size: 12.5px; font-weight: 650; color: #42544a; }
  .promo-row { display: flex; gap: 8px; }
  .promo input { flex: 1; min-width: 0; padding: 10px 12px; border-radius: 10px; border: 1px solid #ddd6c6; background: #fbfaf6; font: inherit; font-size: 14px; text-transform: uppercase; }
  .promo-hint { font-size: 12px; color: #8a958d; }
  .promo-ok { background: #e8f3ec; border: 1px solid #bcdcc8; color: #1f513f; padding: 9px 12px; border-radius: 10px; font-size: 13px; font-weight: 600; }
  .promo-err { background: #fdeceb; border: 1px solid #f3c4bf; color: #9a352c; padding: 9px 12px; border-radius: 10px; font-size: 13px; font-weight: 600; }
  .line { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14.5px; color: #42544a; }
  .line.discount { color: #1f7a52; }
  .line.total { border-top: 1px solid #e7e1d4; margin-top: 8px; padding-top: 14px; font-size: 19px; font-weight: 750; color: #173f31; }
  .continue { display: inline-block; margin-top: 16px; color: #1f513f; font-weight: 600; font-size: 14px; }
  .empty-cart { color: #6b776f; padding: 20px 0; }
  /* login */
  .login-body { min-height: 100vh; display: grid; place-items: center; background: radial-gradient(circle at 20% 10%, #2c6b55, #173f31 60%); padding: 24px; }
  .login-card { width: 100%; max-width: 400px; background: #fff; border-radius: 20px; padding: 34px 34px 30px; box-shadow: 0 30px 80px rgba(0,0,0,0.35); }
  .login-card .brand { margin-bottom: 26px; }
  .login-card h1 { font-size: 28px; margin-bottom: 4px; }
  .login-card p.muted { color: #6b776f; margin: 0 0 22px; font-size: 14px; }
  .login-card form { display: flex; flex-direction: column; gap: 6px; }
  .login-card label { font-size: 12.5px; font-weight: 650; color: #42544a; margin-top: 10px; }
  .login-card input { padding: 11px 13px; border-radius: 10px; border: 1px solid #ddd6c6; background: #fbfaf6; font: inherit; font-size: 14px; }
  .login-card button { margin-top: 20px; appearance: none; border: 0; background: #1f513f; color: #fff; font: inherit; font-weight: 650; font-size: 15px; padding: 12px 16px; border-radius: 11px; cursor: pointer; }
  .login-error { background: #fdeceb; border: 1px solid #f3c4bf; color: #9a352c; padding: 9px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 8px; }
`;

function headerHtml(cartCount: number): string {
  return `<header class="topbar"><div class="topbar-inner">
    <a class="brand" href="/shop"><span class="brand-mark">N</span>Northwind Supply</a>
    <div class="search"><input type="search" aria-label="Search products" placeholder="Search products…"></div>
    <nav class="nav">
      <a href="/shop">Shop</a>
      <a href="/orders">Orders</a>
      <a class="cart-link" href="/cart" aria-label="Cart">Cart <span class="cart-count">${cartCount}</span></a>
    </nav>
  </div></header>`;
}

function loginPage(error = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Sign in — Northwind Supply</title><style>${SHOP_CSS}</style></head>
  <body class="login-body"><main class="login-card">
    <div class="brand"><span class="brand-mark">N</span>Northwind Supply</div>
    <h1>Welcome back</h1><p class="muted">Sign in to continue to your account.</p>
    ${error ? `<div class="login-error" role="alert">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/login">
      <label for="username">Username</label><input id="username" name="username" autocomplete="username">
      <label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password">
      <button type="submit">Sign in</button>
    </form>
  </main></body></html>`;
}

function shopPage(session: Session, added: boolean): string {
  const cards = PRODUCTS.map((p) => `
    <article class="product">
      <div class="thumb" style="background:${p.tint}">${p.glyph}</div>
      <div class="p-body">
        <div class="p-top"><h3>${p.name}</h3><span class="price">$${p.price.toFixed(2)}</span></div>
        <p class="p-desc">${p.name === 'Trail Runner Pro' ? 'Grippy, breathable trail shoes built for mixed terrain.' : p.name === 'Canvas Daypack' ? 'Waxed-canvas pack with a padded laptop sleeve.' : 'Vacuum-insulated steel bottle that keeps drinks cold all day.'}</p>
        <form method="post" action="/cart/add" style="display:contents"><input type="hidden" name="name" value="${p.name}"><button type="submit" class="add" aria-label="Add ${p.name} to cart">Add to cart</button></form>
      </div>
    </article>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Shop — Northwind Supply</title><style>${SHOP_CSS}</style></head>
  <body>${headerHtml(session.cart.length)}
    <main class="wrap">
      <section class="hero">
        <div><span class="eyebrow">TRAIL SEASON IS HERE</span><h1>Gear for long days outside.</h1>
        <p>Lightweight essentials tested on the trails around our workshop — free shipping on orders over $75.</p></div>
        <div class="hero-art">🏔️</div>
      </section>
      ${added ? '<div class="notice" role="status">Trail Runner Pro was added to your cart.</div>' : ''}
      <h2 class="section-title">Featured gear</h2>
      <div class="grid">${cards}</div>
    </main>
  </body></html>`;
}

function cartPage(session: Session, promoError = ''): string {
  const items = session.cart.map((name) => PRODUCTS.find((p) => p.name === name)).filter(Boolean) as CartItem[];
  const subtotal = items.reduce((sum, p) => sum + p.price, 0);
  const discounted = session.promo === 'SAVE10';
  const discount = discounted ? subtotal * 0.1 : 0;
  const total = subtotal - discount;
  const itemRows = items.length
    ? items.map((p) => `<div class="item"><div class="item-thumb" style="background:${p.tint}">${p.glyph}</div>
        <div><div class="item-name">${p.name}</div><div class="item-meta">Qty 1 · Free returns within 30 days</div></div>
        <div class="item-price">$${p.price.toFixed(2)}</div></div>`).join('')
    : '<div class="empty-cart">Your cart is empty. <a class="continue" href="/shop">Browse the shop →</a></div>';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Your cart — Northwind Supply</title><style>${SHOP_CSS}</style></head>
  <body>${headerHtml(session.cart.length)}
    <main class="wrap">
      <h1>Your cart</h1><p class="lead">${items.length} item${items.length === 1 ? '' : 's'} ready to ship.</p>
      <div class="cart-grid">
        <section class="card">${itemRows}</section>
        <aside class="summary card">
          <h2>Order summary</h2>
          <form class="promo" method="post" action="/cart/promo">
            <label for="promo">Promo code</label>
            <div class="promo-row"><input id="promo" name="promo" placeholder="e.g. SAVE10" autocomplete="off" value="${escapeHtml(session.promo)}"><button type="submit">Apply promo</button></div>
            ${promoError ? `<div class="promo-err" role="alert">${escapeHtml(promoError)}</div>` : ''}
            ${discounted ? '<div class="promo-ok" role="status">Promo SAVE10 applied — 10% off</div>' : '<div class="promo-hint">New here? Try code SAVE10 for 10% off.</div>'}
          </form>
          <div class="line" data-testid="subtotal">Subtotal $${subtotal.toFixed(2)}</div>
          ${discounted ? `<div class="line discount">Discount (SAVE10) −$${discount.toFixed(2)}</div>` : ''}
          <div class="line total" data-testid="total">Total $${total.toFixed(2)}</div>
          <a class="continue" href="/shop">← Continue shopping</a>
        </aside>
      </div>
    </main>
  </body></html>`;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k) out[k] = decodeURIComponent(rest.join('='));
  }
  return out;
}
function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}
function sendHtml(res: http.ServerResponse, html: string, status = 200) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

const targetServer = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', TARGET);
  const sid = parseCookies(req.headers.cookie).sid;
  const session = sid ? sessions.get(sid) : undefined;

  if (url.pathname === '/login' && req.method === 'GET') return sendHtml(res, loginPage());
  if (url.pathname === '/login' && req.method === 'POST') {
    const form = new URLSearchParams(await readBody(req));
    if (form.get('username') === 'demo' && form.get('password') === 'demo-pass-123') {
      const newSid = `s${++sidCounter}`;
      sessions.set(newSid, { cart: [], promo: '' });
      res.writeHead(302, { location: '/shop', 'set-cookie': `sid=${newSid}; Path=/; HttpOnly` });
      return res.end();
    }
    return sendHtml(res, loginPage('Invalid username or password'), 401);
  }
  if (!session) { res.writeHead(302, { location: '/login' }); return res.end(); }

  if (url.pathname === '/cart/add' && req.method === 'POST') {
    // Accepts the shop's HTML form posts (name=…) as well as JSON bodies.
    const raw = await readBody(req);
    let name = '';
    if ((req.headers['content-type'] ?? '').includes('application/json')) {
      try { name = String((JSON.parse(raw) as { name?: string }).name ?? ''); } catch { /* ignore */ }
    } else {
      name = new URLSearchParams(raw).get('name') ?? '';
    }
    if (name && PRODUCTS.some((p) => p.name === name)) session.cart.push(name);
    res.writeHead(302, { location: '/shop?added=1' });
    return res.end();
  }
  if (url.pathname === '/shop') return sendHtml(res, shopPage(session, url.searchParams.get('added') === '1'));
  if (url.pathname === '/cart' && req.method === 'GET') return sendHtml(res, cartPage(session));
  if (url.pathname === '/cart/promo' && req.method === 'POST') {
    const form = new URLSearchParams(await readBody(req));
    const code = (form.get('promo') ?? '').trim().toUpperCase();
    if (code === 'SAVE10') { session.promo = code; res.writeHead(302, { location: '/cart' }); return res.end(); }
    session.promo = '';
    return sendHtml(res, cartPage(session, code ? `“${code}” is not a valid promo code.` : 'Enter a promo code first.'));
  }
  if (url.pathname === '/orders') return sendHtml(res, `<!doctype html><html><head><title>Orders — Northwind Supply</title><style>${SHOP_CSS}</style></head><body>${headerHtml(session.cart.length)}<main class="wrap"><h1>Your orders</h1><p class="lead">No orders yet — anything you buy will show up here.</p></main></body></html>`);
  if (url.pathname === '/') { res.writeHead(302, { location: '/shop' }); return res.end(); }
  res.writeHead(404); res.end('Not found');
});

/* ------------------------------------------------------------------ */
/* Mock LLM (OpenAI-compatible) scripted against the live observation  */
/* ------------------------------------------------------------------ */
function refOf(line: string): string {
  return line.slice(1, line.indexOf(']'));
}
function scriptedDecision(user: string): Record<string, unknown> {
  const urlMatch = user.match(/^URL: (.+)$/m);
  const pathname = urlMatch ? new URL(urlMatch[1].trim()).pathname : '/';
  const elements = user.split('\n').filter((l) => /^\[e\d+\] /.test(l));
  const pageText = user.split('Visible page text:\n')[1]?.split('\nWhat is the single next action?')[0] ?? '';
  const history = user.split('ACTIONS ALREADY TAKEN')[1]?.split('CURRENT OBSERVATION')[0] ?? '';

  if (pathname === '/cart') {
    if (pageText.includes('Promo SAVE10 applied') && pageText.includes('Total $108.00')) {
      return {
        thought: 'The promo is applied and the discounted total is visible.',
        action: 'finish', passed: true,
        summary: "The cart shows 'Promo SAVE10 applied — 10% off' and 'Total $108.00', so the $120.00 item is correctly discounted.",
      };
    }
    if (!history.includes('Fill "Promo code"')) {
      const promo = elements.find((l) => l.includes('textbox "Promo code"'));
      if (promo) return { thought: 'Type the SAVE10 promo code into the Promo code field.', action: 'fill', ref: refOf(promo), value: 'SAVE10' };
    }
    if (!history.includes('Click "Apply promo"')) {
      const apply = elements.find((l) => l.includes('button "Apply promo"'));
      if (apply) return { thought: 'Submit the promo code and check the new total.', action: 'click', ref: refOf(apply) };
    }
    return { thought: 'Go back to the shop and try again.', action: 'navigate', value: '/shop' };
  }
  if (pathname === '/shop') {
    if (!history.includes('Add Trail Runner Pro to cart')) {
      const add = elements.find((l) => l.includes('button "Add Trail Runner Pro to cart"'));
      if (add) return { thought: 'Add the Trail Runner Pro to the cart first.', action: 'click', ref: refOf(add) };
    }
    const cart = elements.find((l) => l.includes('link "Cart"'));
    if (cart) return { thought: 'Open the cart to review the order and apply the promo code.', action: 'click', ref: refOf(cart) };
    return { thought: 'Open the cart directly.', action: 'navigate', value: '/cart' };
  }
  return { thought: 'Return to the shop.', action: 'navigate', value: '/shop' };
}

const llmServer = http.createServer(async (req, res) => {
  const raw = await readBody(req);
  let body: any = {};
  try { body = JSON.parse(raw); } catch { /* ignore */ }
  const send = (payload: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); };
  if ((req.url ?? '').startsWith('/v1/chat/completions')) {
    const messages: Array<{ role: string; content: string }> = body.messages ?? [];
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const content = JSON.stringify(scriptedDecision(lastUser));
    return send({ id: 'chatcmpl-mock', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'Unknown mock LLM route' } }));
});

async function listen(server: http.Server, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */
let serverProc: ChildProcess | undefined;

async function cleanup() {
  if (serverProc?.pid) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(serverProc.pid), '/T', '/F'], { windowsHide: true });
    else serverProc.kill('SIGTERM');
  }
  await new Promise<void>((resolve) => targetServer.close(() => resolve()));
  await new Promise<void>((resolve) => llmServer.close(() => resolve()));
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await listen(targetServer, TARGET_PORT);
  await listen(llmServer, LLM_PORT);
  serverProc = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(APP_PORT), E2E_DATA_DIR: DATA_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let serverLog = '';
  serverProc.stdout?.on('data', (d: Buffer) => { serverLog += d.toString(); });
  serverProc.stderr?.on('data', (d: Buffer) => { serverLog += d.toString(); });

  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${API}/health`)).ok) { ready = true; break; } } catch { /* not up yet */ }
    await wait(200);
  }
  if (!ready) throw new Error(`Screenshot server did not start.\n${serverLog}`);

  // Clean seeded demo content so the screenshots show a focused, realistic workspace.
  for (const t of await api<any[]>('GET', '/tests')) await api('DELETE', `/tests/${t.id}`);
  for (const a of await api<any[]>('GET', '/applications')) await api('DELETE', `/applications/${a.id}`);

  // The AI run calls a local mock LLM through the regular OpenAI provider path (base URL override).
  await api('PUT', '/settings', {
    llmProvider: 'openai', llmModel: 'gpt-4o-mini', llmBaseUrl: `http://127.0.0.1:${LLM_PORT}/v1`, llmApiKey: LLM_KEY,
  });

  const auth = await api('POST', '/auth-profiles', {
    name: 'Northwind demo login', type: 'form', username: 'demo', password: 'demo-pass-123',
    loginUrl: '/login', userField: 'label=Username', passField: 'label=Password',
    submitLocator: { strategy: 'role', value: 'button', name: 'Sign in' }, successUrlPattern: '**/shop',
  });
  const app = await api('POST', '/applications', {
    name: 'Northwind Supply', baseUrl: TARGET, browser: 'chromium', headless: true,
    viewportWidth: 1280, viewportHeight: 800, defaultTimeoutMs: 8000, ignoreHTTPSErrors: false,
    authProfileId: auth.id, env: {},
  });
  await api('POST', '/secrets', { applicationId: app.id, key: 'SHOP_PASS', value: 'demo-pass-123' });

  const cart: Array<{ id: string; type: string; description?: string; locator?: unknown; fallbacks?: unknown; url?: string; expected?: string; assertion?: string; name?: string }> = [
    { id: 's1', type: 'navigate', url: '{{baseUrl}}/shop', description: 'Open the shop' },
    { id: 's2', type: 'click', description: 'Add the Trail Runner Pro', locator: { strategy: 'role', value: 'button', name: 'Add Trail Runner Pro to cart' }, fallbacks: [{ strategy: 'css', value: 'button[aria-label="Add Trail Runner Pro to cart"]' }] },
    { id: 's3', type: 'click', description: 'Open the cart', locator: { strategy: 'role', value: 'link', name: 'Cart' }, fallbacks: [{ strategy: 'css', value: 'a.cart-link' }] },
    { id: 's4', type: 'assert', description: 'Cart heading is visible', assertion: 'visible', locator: { strategy: 'role', value: 'heading', name: 'Your cart' }, expected: '' },
    { id: 's5', type: 'assert', description: 'Subtotal before discount', assertion: 'containsText', locator: { strategy: 'testId', value: 'subtotal' }, expected: 'Subtotal $120.00' },
    { id: 's6', type: 'screenshot', name: 'cart', description: 'Capture the cart' },
  ];
  const manualTest = await api('POST', '/tests', {
    name: 'Cart: add item and verify subtotal', applicationId: app.id, mode: 'manual',
    description: 'Deterministic cart flow: add Trail Runner Pro, open the cart, check the subtotal, capture a screenshot.',
    steps: cart, tags: ['smoke', 'checkout'],
  });
  const aiTest = await api('POST', '/tests', {
    name: 'AI: apply promo code and verify cart total', applicationId: app.id, mode: 'ai',
    description: 'Adds a product, applies SAVE10 and proves the discounted total.',
    prompt: "Open the shop, add the 'Trail Runner Pro' to the cart, open the cart, apply the promo code 'SAVE10', and verify the page shows 'Promo SAVE10 applied' and a total of $108.00.",
    maxSteps: 12, timeoutMs: 180_000, retries: 0, tags: ['ai', 'checkout', 'smoke'],
  });
  await api('POST', '/tests', {
    name: "AI: search for 'bottle' and verify the result", applicationId: app.id, mode: 'ai',
    description: 'Uses the search box and checks the matching product is shown.',
    prompt: "Use the shop search to look for 'bottle' and verify that the Insulated Bottle product is shown.",
    maxSteps: 8, timeoutMs: 180_000, tags: ['ai', 'search'],
  });
  await api('POST', '/tests', {
    name: 'Login: sign in with demo account', applicationId: app.id, mode: 'manual', isFlow: true,
    description: 'Reusable sign-in flow for tests that need to start from the login page.',
    steps: [
      { id: 'l1', type: 'navigate', url: '{{baseUrl}}/login' },
      { id: 'l2', type: 'fill', locator: { strategy: 'label', value: 'Username' }, value: 'demo' },
      { id: 'l3', type: 'fill', locator: { strategy: 'label', value: 'Password' }, value: '{{secrets.SHOP_PASS}}' },
      { id: 'l4', type: 'click', locator: { strategy: 'role', value: 'button', name: 'Sign in' } },
      { id: 'l5', type: 'waitFor', expectation: 'url', value: '**/shop' },
    ],
    tags: ['auth'],
  });

  console.log('Running the manual test…');
  const manualRun = await waitRun((await api('POST', '/runs', { testId: manualTest.id })).id);
  if (manualRun.status !== 'passed') throw new Error(`Manual run did not pass: ${manualRun.error}`);

  console.log('Running the AI test (mock LLM)…');
  const aiRun = await waitRun((await api('POST', '/runs', { testId: aiTest.id })).id);
  if (aiRun.status !== 'passed') throw new Error(`AI run did not pass: ${aiRun.error}`);

  // Back to the default provider presentation (key stays saved) for the editor/settings shots.
  await api('PUT', '/settings', { llmProvider: 'openai', llmModel: 'gpt-4o-mini', llmBaseUrl: '' });

  // The final screenshot the AI saved as proof.
  const proofSource = path.join(DATA_DIR, 'artifacts', aiRun.id, 'ai-final.png');
  fs.copyFileSync(proofSource, path.join(OUT_DIR, 'ai-final.png'));

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
  const page = await context.newPage();
  // .main is its own scroll container (the window itself never scrolls), so "full page" shots
  // temporarily grow the viewport to fit the content instead of using Playwright's fullPage.
  const shot = async (name: string, fitContent = false) => {
    await wait(500);
    let grown = false;
    if (fitContent) {
      const needed = await page.evaluate(() => {
        const main = document.querySelector('.main') as HTMLElement | null;
        return Math.ceil(main?.scrollHeight ?? document.documentElement.scrollHeight);
      });
      const target = Math.min(1700, Math.max(900, needed));
      if (target > 900) {
        await page.setViewportSize({ width: 1440, height: target });
        await wait(400);
        grown = true;
      }
    }
    await page.screenshot({ path: path.join(OUT_DIR, name) });
    if (grown) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await wait(250);
    }
    console.log(`  saved docs/screenshots/${name}`);
  };
  const go = async (hash: string) => {
    await page.goto(`${BASE}/#${hash}`);
    await page.reload();
  };

  // 1. Tests list (manual + AI tests)
  await go('/tests');
  await page.waitForSelector('table');
  await page.waitForFunction(() => document.body.innerText.includes('AI: apply promo code and verify cart total'));
  await shot('tests.png');

  // 2. New test modal with both modes (AI selected)
  await page.getByRole('button', { name: 'New test' }).click();
  await page.getByRole('button', { name: /AI prompt test/ }).click();
  await page.waitForSelector('.mode-card.active');
  await shot('new-test.png');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // 3. AI prompt test editor
  await go(`/tests/${aiTest.id}`);
  await page.waitForFunction(() => document.body.innerText.includes('How an AI test runs'));
  await page.waitForSelector('.badge-passed');
  await shot('ai-editor.png', true);

  // 4. Manual test editor (expand one assertion step to show the visual builder)
  await go(`/tests/${manualTest.id}`);
  await page.waitForSelector('.step-card');
  await page.locator('.step-card').nth(4).locator('.step-head').click();
  await page.waitForSelector('.step-card.expanded');
  await shot('manual-editor.png', true);

  // 5. AI run detail: agent actions, logs and proof artifacts
  await go(`/runs/${aiRun.id}`);
  await page.waitForFunction(() => document.body.innerText.includes('AI test passed'));
  await page.waitForSelector('.artifact-thumb');
  await shot('run-detail.png', true);

  // 6. Runs history
  await go('/runs');
  await page.waitForFunction(() => document.body.innerText.includes('AI: apply promo code and verify cart total'));
  await shot('runs.png');

  // 7. Settings: AI provider section
  await go('/settings');
  await page.waitForFunction(() => document.body.innerText.includes('AI prompt tests — bring your own key'));
  await shot('settings.png', true);

  await browser.close();
  console.log(`\nSaved ${aiRun.stepResults.length} AI agent actions, ${aiRun.logs.length} log lines; run duration ${aiRun.durationMs}ms.`);
  console.log(`All screenshots written to ${OUT_DIR}`);
}

main().catch((err) => {
  console.error('Screenshot capture failed:', err);
  process.exitCode = 1;
}).finally(async () => {
  await cleanup();
});
