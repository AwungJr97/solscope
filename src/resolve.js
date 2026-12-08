// SolScope — resolve a user-supplied token (ticker/symbol or Solana mint
// address) to a CoinGecko coin identity: { id, symbol, name, mint }.
// Mint addresses are matched against the CoinGecko coin list's Solana
// platform addresses, so no API key is needed for resolution.

const cg = require('./coingecko');

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function looksLikeMint(input) {
  return BASE58.test(input.trim());
}

// Resolve a mint address -> coin id via the cached coin list.
async function resolveMint(mint) {
  const list = await cg.coinsList();
  const hit = list.find((c) => c.platforms && c.platforms.solana === mint);
  if (!hit) return null;
  return { id: hit.id, symbol: hit.symbol, name: hit.name, mint };
}

// Resolve a ticker/symbol -> coin id. Uses CoinGecko /search (ranked by
// relevance/market cap) instead of scanning the raw list, so a bare ticker
// like "sol" resolves to Solana itself rather than a same-symbol meme
// token. If the top-ranked exact match is not a Solana token, the first
// exact match that IS on Solana wins (this is a Solana tool).
async function resolveTicker(ticker) {
  const sym = ticker.trim().toLowerCase();
  const list = await cg.coinsList();
  const platformsById = new Map(list.map((c) => [c.id, c.platforms || {}]));
  const solanaMint = (id) => platformsById.get(id)?.solana || null;

  const search = await cg.search(ticker.trim());
  const exact = (search.coins || []).filter((c) => (c.symbol || '').toLowerCase() === sym);
  if (exact.length === 0) {
    // Fallback: scan the cached list.
    const fromList = list.filter((c) => c.symbol.toLowerCase() === sym);
    if (fromList.length === 0) return null;
    const withSol = fromList.filter((c) => c.platforms?.solana);
    const pick = withSol[0] || fromList[0];
    return { id: pick.id, symbol: pick.symbol, name: pick.name, mint: pick.platforms?.solana || null };
  }
  const ranked = [...exact].sort(
    (a, b) => (a.market_cap_rank ?? Infinity) - (b.market_cap_rank ?? Infinity)
  );
  const top = ranked[0];
  const topIsSolana = !!solanaMint(top.id) || Object.keys(platformsById.get(top.id) || {}).length === 0;
  if (topIsSolana) {
    return { id: top.id, symbol: top.symbol, name: top.name, mint: solanaMint(top.id) };
  }
  const solMatch = ranked.find((c) => solanaMint(c.id));
  if (solMatch) {
    return {
      id: solMatch.id, symbol: solMatch.symbol, name: solMatch.name,
      mint: solanaMint(solMatch.id),
      disambiguatedFrom: top.id,
    };
  }
  return { id: top.id, symbol: top.symbol, name: top.name, mint: null };
}

async function resolve(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) throw new Error('No token given. Usage: solscope <ticker-or-mint>');
  if (looksLikeMint(trimmed)) {
    const hit = await resolveMint(trimmed);
    if (hit) return hit;
    // Unlisted on CoinGecko: still usable with the onchain tier if a key
    // is present; otherwise we cannot build a grounded memo.
    if (cg.hasKey()) return { id: null, symbol: null, name: null, mint: trimmed, unlisted: true };
    throw new Error(
      `Mint ${trimmed} is not listed on CoinGecko and no CoinGecko API key is set.\n` +
      'Set COINGECKO_API_KEY (Analyst plan) to research unlisted tokens via the onchain endpoints.'
    );
  }
  const hit = await resolveTicker(trimmed);
  if (!hit) throw new Error(`No Solana token found for ticker "${trimmed}" on CoinGecko.`);
  return hit;
}

module.exports = { looksLikeMint, resolveMint, resolveTicker, resolve };
