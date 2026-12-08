// SolScope — due-diligence memo builder.
// Every figure in the memo comes from a live API call and is tagged with
// its source endpoint. Nothing is invented: if a data point is not
// available (e.g. holder data without an API key), the section says so
// instead of guessing. The verdict section is rule-based and cites the
// numbers each rule is derived from.

const cg = require('./coingecko');
const solana = require('./solana');

const fmt = {
  usd(n, digits = 2) {
    if (n === null || n === undefined || n === '') return 'n/a';
    n = Number(n);
    if (!Number.isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (Math.abs(n) >= 1) return `$${n.toLocaleString('en-US', { maximumFractionDigits: digits })}`;
    return `$${n.toFixed(8)}`;
  },
  num(n) {
    if (n === null || n === undefined || n === '') return 'n/a';
    n = Number(n);
    if (!Number.isFinite(n)) return 'n/a';
    return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  },
  pct(n) {
    if (n === null || n === undefined || n === '') return 'n/a';
    n = Number(n);
    if (!Number.isFinite(n)) return 'n/a';
    return `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
  },
  date(ts) {
    return new Date(ts).toISOString().slice(0, 10);
  },
};

// CoinGecko onchain endpoints return most numeric fields as strings
// (e.g. top_holders percentage: "10.3951", value: "17814777.9").
// Coerce defensively; non-numeric / missing values become null.
function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function priceStats(chart) {
  const prices = chart.prices || [];
  if (prices.length < 2) return null;
  const vals = prices.map((p) => p[1]);
  const now = vals[vals.length - 1];
  const dayMs = 24 * 60 * 60 * 1000;
  const cutoff7 = prices[prices.length - 1][0] - 7 * dayMs;
  const p7 = prices.find((p) => p[0] >= cutoff7)?.[1] ?? vals[0];
  const p30 = vals[0];
  const high = Math.max(...vals);
  const low = Math.min(...vals);
  // Daily volatility: std dev of daily log returns, from one (last) price
  // per calendar day. The 30d chart is hourly, so consecutive points are
  // ~1h apart and must not be treated as daily returns.
  const byDay = new Map();
  for (const [ts, price] of prices) {
    byDay.set(new Date(ts).toISOString().slice(0, 10), price); // last wins
  }
  const dailyCloses = [...byDay.values()];
  const daily = [];
  for (let i = 1; i < dailyCloses.length; i++) {
    if (dailyCloses[i - 1] > 0 && dailyCloses[i] > 0) {
      daily.push(Math.log(dailyCloses[i] / dailyCloses[i - 1]));
    }
  }
  const mean = daily.reduce((a, b) => a + b, 0) / Math.max(daily.length, 1);
  const variance = daily.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(daily.length, 1);
  return {
    now,
    change7d: ((now - p7) / p7) * 100,
    change30d: ((now - p30) / p30) * 100,
    high30d: high,
    low30d: low,
    dailyVolatilityPct: Math.sqrt(variance) * 100,
    points: prices.length,
    from: fmt.date(prices[0][0]),
    to: fmt.date(prices[prices.length - 1][0]),
  };
}

async function buildMemo(identity, { days = 30 } = {}) {
  const sources = [];
  const note = (endpoint) => sources.push({ endpoint, at: new Date().toISOString() });
  const memo = {
    token: { id: identity.id, symbol: identity.symbol, name: identity.name, mint: identity.mint },
    generatedAt: new Date().toISOString(),
    tier: cg.tier().name,
    days,
    sections: {},
    sources,
  };

  // ---- 1. Overview + market data (CoinGecko /coins/{id}) ----
  let coinData = null;
  if (identity.id) {
    coinData = await cg.coin(identity.id);
    note(`GET /coins/${identity.id}`);
    const md = coinData.market_data || {};
    memo.sections.overview = {
      name: coinData.name,
      symbol: (coinData.symbol || '').toUpperCase(),
      coingeckoId: coinData.id,
      coingeckoUrl: `https://www.coingecko.com/en/coins/${coinData.id}`,
      mint: identity.mint,
      categories: coinData.categories || [],
      priceUsd: md.current_price?.usd ?? null,
      marketCapUsd: md.market_cap?.usd ?? null,
      fdvUsd: md.fully_diluted_valuation?.usd ?? null,
      volume24hUsd: md.total_volume?.usd ?? null,
      circulatingSupply: md.circulating_supply ?? null,
      totalSupply: md.total_supply ?? null,
      maxSupply: md.max_supply ?? null,
      athUsd: md.ath?.usd ?? null,
      atlUsd: md.atl?.usd ?? null,
      change24hPct: md.price_change_percentage_24h ?? null,
      change7dPct: md.price_change_percentage_7d ?? null,
      change30dPct: md.price_change_percentage_30d ?? null,
    };
  } else {
    memo.sections.overview = {
      name: identity.name || 'Unlisted token',
      symbol: identity.symbol || '',
      coingeckoId: null,
      mint: identity.mint,
      unlisted: true,
    };
  }

  // ---- 2. Price history (CoinGecko /coins/{id}/market_chart) ----
  if (identity.id) {
    const chart = await cg.marketChart(identity.id, days);
    note(`GET /coins/${identity.id}/market_chart?vs_currency=usd&days=${days}`);
    memo.sections.price = priceStats(chart);
  }

  // ---- 3. Liquidity & venues (CoinGecko /coins/{id}/tickers) ----
  if (identity.id) {
    const tk = await cg.tickers(identity.id);
    note(`GET /coins/${identity.id}/tickers`);
    const tickers = (tk.tickers || [])
      .map((t) => ({
        venue: t.market?.name,
        pair: `${t.base}/${t.target}`,
        volumeUsd24h: t.converted_volume?.usd ?? null,
        spreadPct: toNum(t.bid_ask_spread_percentage),
        trustScore: t.trust_score ?? null,
        isDex: /orca|raydium|meteora|jupiter|pump|dex/i.test(t.market?.name || ''),
      }))
      .filter((t) => t.venue)
      .sort((a, b) => (b.volumeUsd24h || 0) - (a.volumeUsd24h || 0));
    const dexTickers = tickers.filter((t) => t.isDex);
    memo.sections.liquidity = {
      venues: tickers.slice(0, 10),
      venueCount: tickers.length,
      dexVenueCount: dexTickers.length,
      topDexVolumeUsd24h: dexTickers.slice(0, 5).reduce((s, t) => s + (t.volumeUsd24h || 0), 0),
    };
  }

  // ---- 4. Onchain pools (Analyst tier: CoinGecko /onchain/.../pools) ----
  if (cg.hasKey() && identity.mint) {
    try {
      const pools = await cg.onchainTokenPools(identity.mint);
      note(`GET /onchain/networks/solana/tokens/${identity.mint}/pools`);
      memo.sections.pools = (pools.data || []).slice(0, 5).map((p) => {
        const a = p.attributes || {};
        return {
          dex: p.relationships?.dex?.data?.id || a.dex_id || 'unknown',
          name: a.name || null,
          reserveUsd: a.reserve_in_usd ? Number(a.reserve_in_usd) : null,
          volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : null,
          priceUsd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
          poolAddress: a.address || null,
        };
      });
    } catch (e) {
      memo.sections.pools = { unavailable: `onchain pools fetch failed: ${e.message}` };
    }
  } else {
    memo.sections.pools = {
      unavailable: cg.hasKey()
        ? 'no mint address to query pools for'
        : 'requires COINGECKO_API_KEY (Analyst plan) — onchain endpoints return 401 without a key',
    };
  }

  // ---- 5. Holders (Analyst tier: CoinGecko /onchain/.../top_holders) ----
  if (cg.hasKey() && identity.mint) {
    try {
      const holders = await cg.onchainTopHolders(identity.mint, 10);
      note(`GET /onchain/networks/solana/tokens/${identity.mint}/top_holders`);
      const list = (holders.data?.attributes?.holders || []).map((h) => ({
        rank: toNum(h.rank),
        address: h.address ?? null,
        label: h.label || null,
        // Live shape (Analyst API): percentage/value/amount are STRINGS,
        // e.g. percentage: "10.3951", value: "17814777.9".
        // Coerce; the old code passed strings through, so the reduce below
        // concatenated them ("010.3951…") and .toFixed() crashed.
        percentage: toNum(h.percentage ?? h.share_percentage),
        balanceUsd: toNum(h.value ?? h.balance_usd ?? h.value_usd),
        amount: toNum(h.amount),
      }));
      const top10Share = list.reduce((s, h) => s + (h.percentage ?? 0), 0);
      memo.sections.holders = {
        top: list,
        top10SharePct: top10Share || null,
        top1SharePct: list[0]?.percentage ?? null,
      };
    } catch (e) {
      memo.sections.holders = { unavailable: `top holders fetch failed: ${e.message}` };
    }
  } else {
    memo.sections.holders = {
      unavailable: cg.hasKey()
        ? 'no mint address to query holders for'
        : 'requires COINGECKO_API_KEY (Analyst plan) — top_holders is an Analyst-and-above endpoint',
    };
  }

  // ---- 6. Security (Solana RPC mint account + CoinGecko listing) ----
  // 'no-mint' = native coin (e.g. SOL itself) with no mint account;
  // null = a mint exists but the RPC call failed.
  const mintInfo = identity.mint ? await solana.mintInfo(identity.mint) : 'no-mint';
  if (identity.mint) note(`Solana RPC getAccountInfo + getTokenSupply (${identity.mint})`);
  memo.sections.security = {
    mintAuthority: mintInfo === 'no-mint' ? 'no-mint'
      : mintInfo ? mintInfo.mintAuthority : 'unavailable',
    freezeAuthority: mintInfo === 'no-mint' ? 'no-mint'
      : mintInfo ? mintInfo.freezeAuthority : 'unavailable',
    mintRenounced: mintInfo === 'no-mint' ? null : mintInfo ? mintInfo.mintAuthority === null : null,
    freezeRenounced: mintInfo === 'no-mint' ? null : mintInfo ? mintInfo.freezeAuthority === null : null,
    decimals: mintInfo && mintInfo !== 'no-mint' ? mintInfo.decimals : null,
    supplyUi: mintInfo && mintInfo !== 'no-mint' ? mintInfo.supplyUi : null,
    listedOnCoingecko: !!identity.id,
    categories: memo.sections.overview.categories || [],
  };

  // ---- 7. Comparables (CoinGecko /coins/markets by category) ----
  // Prefer thematic categories (e.g. "Meme", "Solana Meme") over generic
  // ones ("BNB Chain Ecosystem", index lists) — the latter produce
  // meaningless peer groups. Show the peers around the subject's own
  // market-cap rank, not just the category's top 8.
  if (identity.id && memo.sections.overview.categories?.length) {
    try {
      const cats = await cg.categoriesList();
      note('GET /coins/categories/list');
      // Normalize names so "Layer 1 (L1)" matches the list entry "Layer 1".
      const norm = (s) => String(s).toLowerCase().replace(/\s*\(.*?\)\s*/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
      const byName = new Map(cats.map((c) => [norm(c.name), c.category_id]));
      const scoreCategory = (name) => {
        const n = name.toLowerCase();
        let s = 0;
        if (/meme|dog|cat|ai |defi|gaming|layer|depin|rwa/.test(n)) s += 2;
        if (/solana/.test(n)) s += 1;
        if (/ecosystem$/.test(n)) s -= 3;
        if (/index|gmci|coinbase 50|made in usa/.test(n)) s -= 3;
        return s;
      };
      const ordered = [...memo.sections.overview.categories].sort(
        (a, b) => scoreCategory(b) - scoreCategory(a)
      );
      for (const catName of ordered) {
        const catId = byName.get(norm(catName));
        if (!catId) continue;
        const peers = await cg.marketsByCategory(catId, 100);
        note(`GET /coins/markets?category=${catId}`);
        if (peers.length >= 3) {
          const rows = peers.map((p) => ({
            id: p.id, symbol: p.symbol, name: p.name,
            marketCapUsd: p.market_cap ?? null,
            change24hPct: p.price_change_percentage_24h ?? null,
            change7dPct: p.price_change_percentage_7d_in_currency ?? null,
            change30dPct: p.price_change_percentage_30d_in_currency ?? null,
          }));
          const rankIdx = rows.findIndex((r) => r.id === identity.id);
          const rank = rankIdx >= 0 ? rankIdx + 1 : null;
          // Window of 8 peers centred on the subject; top 8 if not ranked.
          let window;
          if (rankIdx >= 0) {
            const start = Math.max(0, Math.min(rankIdx - 3, rows.length - 8));
            window = rows.slice(start, start + 8);
          } else {
            window = rows.slice(0, 8);
          }
          memo.sections.comparables = {
            category: catName,
            categoryId: catId,
            peers: window,
            subjectRankByMarketCap: rank,
            peerCount: rows.length,
          };
          break;
        }
      }
      if (!memo.sections.comparables) {
        memo.sections.comparables = { unavailable: 'no category with enough listed peers' };
      }
    } catch (e) {
      memo.sections.comparables = { unavailable: `comparables fetch failed: ${e.message}` };
    }
  } else {
    memo.sections.comparables = { unavailable: 'no CoinGecko categories for this token' };
  }

  // ---- 8. Verdict (rule-based, each line cites its inputs) ----
  memo.sections.verdict = buildVerdict(memo);
  return memo;
}

function buildVerdict(memo) {
  const out = [];
  const o = memo.sections.overview || {};
  const p = memo.sections.price || {};
  const s = memo.sections.security || {};
  const h = memo.sections.holders || {};
  const l = memo.sections.liquidity || {};

  if (s.mintRenounced === true) out.push('Mint authority renounced — no new tokens can ever be minted (Solana RPC).');
  else if (s.mintRenounced === false) out.push('FLAG: mint authority is still active — supply can be increased by the holder of that authority (Solana RPC).');
  if (s.freezeRenounced === true) out.push('Freeze authority renounced — balances cannot be frozen (Solana RPC).');
  else if (s.freezeRenounced === false) out.push('FLAG: freeze authority is still active — balances can be frozen by the holder of that authority (Solana RPC).');

  if (o.change30dPct !== null && o.change30dPct !== undefined) {
    if (o.change30dPct <= -20) out.push(`Downtrend: ${fmt.pct(o.change30dPct)} over 30 days (CoinGecko market data).`);
    else if (o.change30dPct >= 20) out.push(`Uptrend: ${fmt.pct(o.change30dPct)} over 30 days (CoinGecko market data).`);
    else out.push(`Range-bound: ${fmt.pct(o.change30dPct)} over 30 days (CoinGecko market data).`);
  }
  if (o.athUsd && o.priceUsd) {
    const dd = ((o.priceUsd - o.athUsd) / o.athUsd) * 100;
    if (dd <= -90) out.push(`Deep drawdown: ${fmt.pct(dd)} below all-time high ${fmt.usd(o.athUsd)} (CoinGecko market data).`);
    else out.push(`Drawdown from all-time high: ${fmt.pct(dd)} (CoinGecko market data).`);
  }
  if (o.volume24hUsd && o.marketCapUsd) {
    const ratio = (o.volume24hUsd / o.marketCapUsd) * 100;
    if (ratio < 1) out.push(`Thin trading: 24h volume is ${ratio.toFixed(2)}% of market cap (CoinGecko market data).`);
    else if (ratio > 10) out.push(`Very active trading: 24h volume is ${ratio.toFixed(1)}% of market cap (CoinGecko market data).`);
    else out.push(`Trading activity: 24h volume is ${ratio.toFixed(1)}% of market cap (CoinGecko market data).`);
  }
  if (p.dailyVolatilityPct !== undefined && p.dailyVolatilityPct !== null) {
    out.push(`Daily volatility (30d): ${p.dailyVolatilityPct.toFixed(1)}% std dev of daily returns (CoinGecko market chart).`);
  }
  if (h.top10SharePct) {
    if (h.top10SharePct > 50) out.push(`FLAG: top 10 holders control ${h.top10SharePct.toFixed(1)}% of supply — concentrated ownership (CoinGecko top_holders).`);
    else out.push(`Top 10 holders control ${h.top10SharePct.toFixed(1)}% of supply (CoinGecko top_holders).`);
  }
  if (l.dexVenueCount !== undefined) {
    out.push(`Traded on ${l.venueCount} venues incl. ${l.dexVenueCount} Solana DEX(s) (CoinGecko tickers).`);
  }
  if (memo.sections.comparables?.subjectRankByMarketCap) {
    const c = memo.sections.comparables;
    out.push(`Ranked #${c.subjectRankByMarketCap} by market cap among ${c.peerCount} peers in "${c.category}" (CoinGecko markets).`);
  }
  if (out.length === 0) out.push('Not enough data to derive a verdict — see the sections above.');
  return out;
}

// ---- Rendering -----------------------------------------------------------

function renderMarkdown(memo) {
  const o = memo.sections.overview || {};
  const p = memo.sections.price || {};
  const l = memo.sections.liquidity || {};
  const pools = memo.sections.pools;
  const h = memo.sections.holders || {};
  const s = memo.sections.security || {};
  const c = memo.sections.comparables || {};
  const L = [];
  const title = o.name || memo.token.mint || 'Unknown token';
  L.push(`# Due-Diligence Memo: ${title} (${(o.symbol || '').toUpperCase() || '—'})`);
  L.push('');
  L.push(`Generated: ${memo.generatedAt} · CoinGecko tier: ${memo.tier} · Window: ${memo.days}d`);
  if (o.mint) L.push(`Mint: \`${o.mint}\``);
  if (o.coingeckoUrl) L.push(`CoinGecko: ${o.coingeckoUrl}`);
  L.push('');
  L.push('> This memo is a data summary, not investment advice. Every figure cites its source; verify before acting.');
  L.push('');

  L.push('## 1. Overview');
  L.push('');
  if (o.unlisted) {
    L.push('Token is **not listed on CoinGecko**. The memo below uses onchain data only.');
  } else {
    L.push(`| Metric | Value | Source |`);
    L.push(`| --- | --- | --- |`);
    L.push(`| Price (USD) | ${fmt.usd(o.priceUsd, 6)} | CoinGecko /coins/${o.coingeckoId} |`);
    L.push(`| Market cap | ${fmt.usd(o.marketCapUsd)} | CoinGecko /coins/${o.coingeckoId} |`);
    L.push(`| Fully diluted valuation | ${fmt.usd(o.fdvUsd)} | CoinGecko /coins/${o.coingeckoId} |`);
    L.push(`| 24h volume | ${fmt.usd(o.volume24hUsd)} | CoinGecko /coins/${o.coingeckoId} |`);
    L.push(`| Circulating / total / max supply | ${fmt.num(o.circulatingSupply)} / ${fmt.num(o.totalSupply)} / ${fmt.num(o.maxSupply)} | CoinGecko /coins/${o.coingeckoId} |`);
    L.push(`| 24h / 7d / 30d change | ${fmt.pct(o.change24hPct)} / ${fmt.pct(o.change7dPct)} / ${fmt.pct(o.change30dPct)} | CoinGecko /coins/${o.coingeckoId} |`);
    L.push(`| All-time high / low | ${fmt.usd(o.athUsd, 6)} / ${fmt.usd(o.atlUsd, 6)} | CoinGecko /coins/${o.coingeckoId} |`);
    if (o.categories?.length) L.push(`| Categories | ${o.categories.join(', ')} | CoinGecko /coins/${o.coingeckoId} |`);
  }
  L.push('');

  L.push('## 2. Price history');
  L.push('');
  if (p.now !== undefined && p.now !== null) {
    L.push(`| Metric | Value | Source |`);
    L.push(`| --- | --- | --- |`);
    L.push(`| Price now | ${fmt.usd(p.now, 6)} | CoinGecko market_chart (${memo.days}d) |`);
    L.push(`| 7d change | ${fmt.pct(p.change7d)} | CoinGecko market_chart (${memo.days}d) |`);
    L.push(`| 30d change | ${fmt.pct(p.change30d)} | CoinGecko market_chart (${memo.days}d) |`);
    L.push(`| 30d high / low | ${fmt.usd(p.high30d, 6)} / ${fmt.usd(p.low30d, 6)} | CoinGecko market_chart (${memo.days}d) |`);
    L.push(`| Daily volatility (30d) | ${p.dailyVolatilityPct?.toFixed(1)}% | CoinGecko market_chart (${memo.days}d) |`);
    L.push(`| Data points | ${p.points} (${p.from} → ${p.to}) | CoinGecko market_chart (${memo.days}d) |`);
  } else {
    L.push('Price history unavailable.');
  }
  L.push('');

  L.push('## 3. Liquidity & venues');
  L.push('');
  if (l.venues?.length) {
    L.push(`| Venue | Pair | 24h volume (USD) | Spread | Source |`);
    L.push(`| --- | --- | --- | --- | --- |`);
    for (const v of l.venues) {
      L.push(`| ${v.venue} | ${v.pair} | ${fmt.usd(v.volumeUsd24h)} | ${v.spreadPct === null ? 'n/a' : v.spreadPct.toFixed(2) + '%'} | CoinGecko tickers |`);
    }
    L.push('');
    L.push(`Venues tracked: ${l.venueCount}, of which ${l.dexVenueCount} Solana DEX(s). Top Solana DEX 24h volume: ${fmt.usd(l.topDexVolumeUsd24h)}.`);
  } else {
    L.push('No venue data available.');
  }
  L.push('');

  L.push('## 4. Onchain pools (DEX liquidity)');
  L.push('');
  if (Array.isArray(pools) && pools.length) {
    L.push(`| DEX | Pool | Reserve (USD) | 24h volume (USD) | Source |`);
    L.push(`| --- | --- | --- | --- | --- |`);
    for (const pool of pools) {
      L.push(`| ${pool.dex} | ${pool.name || pool.poolAddress || '—'} | ${fmt.usd(pool.reserveUsd)} | ${fmt.usd(pool.volume24hUsd)} | CoinGecko onchain pools |`);
    }
  } else if (pools?.unavailable) {
    L.push(`Unavailable: ${pools.unavailable}`);
  } else {
    L.push('No pool data available.');
  }
  L.push('');

  L.push('## 5. Holders & concentration');
  L.push('');
  if (h.top?.length) {
    L.push(`| Rank | Holder | Label | Share | Source |`);
    L.push(`| --- | --- | --- | --- | --- |`);
    for (const holder of h.top) {
      L.push(`| ${holder.rank} | \`${String(holder.address).slice(0, 12)}…\` | ${holder.label || '—'} | ${holder.percentage === null ? 'n/a' : holder.percentage.toFixed(2) + '%'} | CoinGecko top_holders |`);
    }
    L.push('');
    L.push(`Top 10 holders control ${h.top10SharePct?.toFixed(1)}% of supply.`);
  } else if (h.unavailable) {
    L.push(`Unavailable: ${h.unavailable}`);
  } else {
    L.push('No holder data available.');
  }
  L.push('');

  L.push('## 6. Security');
  L.push('');
  const authLabel = (v) =>
    v === null ? 'renounced (null)'
    : v === 'no-mint' ? 'n/a — native coin, no mint account'
    : v === 'unavailable' ? 'unavailable (Solana RPC unreachable)'
    : `\`${String(v).slice(0, 12)}…\` (active)`;
  L.push(`| Check | Result | Source |`);
  L.push(`| --- | --- | --- |`);
  L.push(`| Mint authority | ${authLabel(s.mintAuthority)} | Solana RPC |`);
  L.push(`| Freeze authority | ${authLabel(s.freezeAuthority)} | Solana RPC |`);
  L.push(`| Decimals | ${s.decimals ?? 'n/a'} | Solana RPC |`);
  L.push(`| Supply (onchain) | ${s.supplyUi === null || s.supplyUi === undefined ? 'n/a' : fmt.num(s.supplyUi)} | Solana RPC |`);
  L.push(`| Listed on CoinGecko | ${s.listedOnCoingecko ? 'yes' : 'no'} | CoinGecko /coins/list |`);
  L.push('');

  L.push('## 7. Comparables');
  L.push('');
  if (c.peers?.length) {
    const rankText = c.subjectRankByMarketCap
      ? `Subject ranked #${c.subjectRankByMarketCap} by market cap out of ${c.peerCount} tokens in this category.`
      : `Subject is outside the top ${c.peerCount} of this category by market cap.`;
    L.push(`Category: **${c.category}** (CoinGecko category \`${c.categoryId}\`). ${rankText}`);
    L.push('');
    L.push(`| Token | Market cap | 24h | 7d | 30d | Source |`);
    L.push(`| --- | --- | --- | --- | --- | --- |`);
    for (const peer of c.peers) {
      const mark = peer.id === memo.token.id ? ' **← subject**' : '';
      L.push(`| ${peer.name} (${peer.symbol.toUpperCase()})${mark} | ${fmt.usd(peer.marketCapUsd)} | ${fmt.pct(peer.change24hPct)} | ${fmt.pct(peer.change7dPct)} | ${fmt.pct(peer.change30dPct)} | CoinGecko markets |`);
    }
  } else if (c.unavailable) {
    L.push(`Unavailable: ${c.unavailable}`);
  } else {
    L.push('No comparables available.');
  }
  L.push('');

  L.push('## 8. Verdict (rule-based, derived from the figures above)');
  L.push('');
  for (const line of memo.sections.verdict) L.push(`- ${line}`);
  L.push('');

  L.push('## Sources');
  L.push('');
  for (const src of memo.sources) L.push(`- \`${src.endpoint}\` at ${src.at}`);
  L.push('- Solana RPC: https://api.mainnet-beta.solana.com (getAccountInfo, getTokenSupply)');
  L.push('');
  return L.join('\n');
}

module.exports = { buildMemo, renderMarkdown, fmt };
