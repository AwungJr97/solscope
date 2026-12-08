// SolScope — CoinGecko API client.
// Two tiers, chosen automatically:
//   * No key: public API (https://api.coingecko.com/api/v3), no auth header.
//     Works for /coins/*, /coins/markets, /coins/list, /search.
//     Onchain endpoints (/onchain/*) return 401 without a key.
//   * COINGECKO_API_KEY set: Pro/Analyst API (https://pro-api.coingecko.com/api/v3)
//     with x-cg-pro-api-key. Unlocks the onchain tier (pools, top holders,
//     token info) and much higher rate limits.
//   * COINGECKO_DEMO_API_KEY set: public base + x-cg-demo-api-key header
//     (free Demo plan key; onchain endpoints work at Demo limits).
// No secrets are ever logged. Rate limits are respected: 429 responses are
// retried once after the Retry-After delay, and requests are spaced out.

const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_BASE = 'https://api.coingecko.com/api/v3';
const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';

function tier() {
  if (process.env.COINGECKO_API_KEY) {
    return { base: PRO_BASE, header: 'x-cg-pro-api-key', key: process.env.COINGECKO_API_KEY, name: 'pro' };
  }
  if (process.env.COINGECKO_DEMO_API_KEY) {
    return { base: PUBLIC_BASE, header: 'x-cg-demo-api-key', key: process.env.COINGECKO_DEMO_API_KEY, name: 'demo' };
  }
  return { base: PUBLIC_BASE, header: null, key: null, name: 'public' };
}

function hasKey() {
  return tier().name !== 'public';
}

// Delay between requests. Public tier is rate-limited (~10-30 calls/min),
// so default to 1.2s; keyed tiers can go much faster.
function minDelayMs() {
  if (process.env.COINGECKO_MIN_DELAY_MS) return Number(process.env.COINGECKO_MIN_DELAY_MS);
  return hasKey() ? 150 : 1200;
}

let lastCallAt = 0;
async function throttle() {
  const now = Date.now();
  const wait = minDelayMs() - (now - lastCallAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallAt = Date.now();
}

async function get(pathname, { params = {}, retries = 1 } = {}) {
  const t = tier();
  const url = new URL(t.base + pathname);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  await throttle();
  const headers = { Accept: 'application/json' };
  if (t.header) headers[t.header] = t.key;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (res.status === 429 && retries > 0) {
    const retryAfter = Number(res.headers.get('retry-after') || 30) * 1000;
    await new Promise((r) => setTimeout(r, Math.min(retryAfter, 60000)));
    return get(pathname, { params, retries: retries - 1 });
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`CoinGecko ${res.status} ${pathname}: ${body.slice(0, 200)}`);
    err.status = res.status;
    err.endpoint = pathname;
    throw err;
  }
  return res.json();
}

// ---- Public tier (works without a key) ---------------------------------

async function coin(id) {
  return get(`/coins/${encodeURIComponent(id)}`, {
    params: {
      localization: false, tickers: false, market_data: true,
      community_data: false, developer_data: false, sparkline: false,
    },
  });
}

async function marketChart(id, days = 30) {
  return get(`/coins/${encodeURIComponent(id)}/market_chart`, {
    params: { vs_currency: 'usd', days },
  });
}

async function tickers(id) {
  return get(`/coins/${encodeURIComponent(id)}/tickers`, {
    params: { order: 'volume_desc' },
  });
}

async function marketsByCategory(categoryId, perPage = 8) {
  return get('/coins/markets', {
    params: {
      vs_currency: 'usd', category: categoryId, order: 'market_cap_desc',
      per_page: perPage, page: 1, sparkline: false,
      price_change_percentage: '24h,7d,30d',
    },
  });
}

async function categoriesList() {
  return get('/coins/categories/list');
}

async function search(query) {
  return get('/search', { params: { query } });
}

// Full coin list (id, symbol, name + platform addresses). ~3.8 MB; cached
// locally for 24h so repeated runs don't re-download it.
const CACHE_DIR = path.join(__dirname, '..', '.cache');
const LIST_CACHE = path.join(CACHE_DIR, 'coins-list.json');
const LIST_TTL_MS = 24 * 60 * 60 * 1000;

async function coinsList() {
  try {
    const stat = fs.statSync(LIST_CACHE);
    if (Date.now() - stat.mtimeMs < LIST_TTL_MS) {
      return JSON.parse(fs.readFileSync(LIST_CACHE, 'utf8'));
    }
  } catch { /* cache miss — fetch fresh */ }
  const list = await get('/coins/list', { params: { include_platform: true } });
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(LIST_CACHE, JSON.stringify(list));
  } catch { /* cache is best-effort */ }
  return list;
}

// ---- Onchain tier (Analyst/Pro/Demo key required) ------------------------
// NOTE: these endpoints return 401 without a key and their response shapes
// are implemented from the CoinGecko API docs; verify live once a key lands.

async function onchainToken(mint) {
  return get(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}`);
}

async function onchainTokenInfo(mint) {
  return get(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/info`);
}

async function onchainTokenPools(mint) {
  return get(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools`, {
    params: { include: 'base_token,quote_token,dex' },
  });
}

async function onchainTopHolders(mint, holders = 10) {
  return get(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/top_holders`, {
    params: { holders },
  });
}

module.exports = {
  tier, hasKey, get,
  coin, marketChart, tickers, marketsByCategory, categoriesList, search, coinsList,
  onchainToken, onchainTokenInfo, onchainTokenPools, onchainTopHolders,
};
