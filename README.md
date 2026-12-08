# SolScope — Solana Token Due-Diligence Agent

**Long Tail Hackathon (Superteam + CoinGecko) — AI Agents track.**

SolScope is a CLI (plus a small web UI) that researches any Solana token — by
ticker or mint address — and produces a **due-diligence memo** in which every
figure is traceable to the live data behind it. No invented numbers: if a data
point is not available, the memo says so instead of guessing.

## What it produces

For a token like `bonk` or `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`:

1. **Overview** — price, market cap, FDV, 24h volume, supply, 24h/7d/30d
   changes, ATH/ATL, categories.
2. **Price history** — 30d high/low, 7d and 30d changes, daily volatility
   (std dev of daily returns).
3. **Liquidity & venues** — top trading venues by 24h volume, spread, and how
   much of it is on Solana DEXs.
4. **Onchain pools** — top DEX pools by reserve and volume *(Analyst key)*.
5. **Holders & concentration** — top 10 holders and their combined share
   *(Analyst key)*.
6. **Security** — mint authority and freeze authority read directly from the
   Solana mint account (renounced or still active), decimals, onchain supply.
7. **Comparables** — peers from the token's most specific CoinGecko category,
   shown around the subject's own market-cap rank.
8. **Verdict** — rule-based findings, each citing the numbers it derives from.

See a real example: [examples/bonk-memo.md](examples/bonk-memo.md).

## The CoinGecko API's role

CoinGecko is the core data source. The agent uses:

- `GET /coins/{id}` — market data, categories, supply
- `GET /coins/{id}/market_chart` — price history
- `GET /coins/{id}/tickers` — venues, volume, spreads
- `GET /coins/list?include_platform=true` — resolves mint addresses to coins
- `GET /coins/markets?category=…` — comparables
- `GET /onchain/networks/solana/tokens/{mint}/pools` — DEX pools *(keyed)*
- `GET /onchain/networks/solana/tokens/{mint}/top_holders` — holder
  concentration *(keyed, Analyst plan and above)*

The agent works **without a key** on the public API (rate-limited, ~10s per
memo) and automatically upgrades to the onchain tier when
`COINGECKO_API_KEY` is set — no code changes needed.

## How it uses Solana

- Every token is identified by its **Solana mint address** (resolved from a
  ticker via CoinGecko's platform data, or given directly).
- The security section reads the mint account from the **Solana JSON-RPC**
  (`getAccountInfo`, `getTokenSupply`) to check mint/freeze authorities —
  real onchain state, not a third-party label.
- DEX liquidity is measured from Solana DEX venues (Orca, Raydium, Meteora)
  in the tickers, and from onchain pools when a key is present.

## Usage

```bash
# CLI — no key needed (public tier)
node src/cli.js bonk
node src/cli.js DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --out memo.md
node src/cli.js sol --days 7 --json

# With an Analyst key (unlocks onchain pools + top holders)
COINGECKO_API_KEY=<your key> node src/cli.js bonk

# Web UI
npm run web        # http://localhost:3000
```

Requirements: Node.js 18+ (uses built-in `fetch`). **Zero dependencies.**

Copy `.env.example` to `.env` and fill in your own key:

```bash
cp .env.example .env
```

Environment variables:

| Variable | Purpose |
| --- | --- |
| `COINGECKO_API_KEY` | Analyst/Pro key — unlocks onchain endpoints |
| `COINGECKO_DEMO_API_KEY` | Free Demo key (public base + `x-cg-demo-api-key`) |
| `SOLANA_RPC_URL` | Solana RPC endpoint (default: public mainnet-beta) |
| `COINGECKO_MIN_DELAY_MS` | Request spacing (default: 1200 public, 150 keyed) |

## Demo

```bash
bash demo.sh   # runs the CLI on BONK and prints the memo
```

Demo video (1:38): https://github.com/AwungJr97/solscope/blob/main/solscope-demo.mp4

## Screenshots

Web UI — enter a ticker or mint address:

![SolScope web UI](docs/web-ui-home.png)

Due-diligence memo for BONK, with onchain pools and top holders (Analyst key):

![SolScope memo for BONK](docs/web-ui-bonk-memo-keyed.png)

## Project structure

```
solscope/
├── src/
│   ├── cli.js        # CLI entry
│   ├── web.js        # small web UI (same engine as the CLI)
│   ├── coingecko.js  # CoinGecko client (public + Pro/Analyst tiers)
│   ├── solana.js     # Solana RPC client (mint account, supply)
│   ├── resolve.js    # ticker / mint -> CoinGecko identity
│   └── memo.js       # memo builder + Markdown renderer
├── examples/         # sample memos (BONK, JUP, SOL)
├── demo.sh           # demo script
└── package.json      # zero dependencies
```

## Notes

- The memo is a data summary, not investment advice.
- All figures are fetched live at run time; the `Sources` section of every
  memo lists each endpoint called and when.
- No API keys or secrets are stored in this repo. Keys come only from
  environment variables.

## License

MIT
