#!/usr/bin/env node
// SolScope CLI — Solana token due-diligence agent.
//   node src/cli.js <ticker-or-mint> [--days 30] [--json] [--out memo.md]
//   COINGECKO_API_KEY=<Analyst key> node src/cli.js bonk   (unlocks onchain pools + holders)
// Env vars: COINGECKO_API_KEY, COINGECKO_DEMO_API_KEY, SOLANA_RPC_URL.

const fs = require('node:fs');
const { resolve } = require('./resolve');
const { buildMemo, renderMarkdown } = require('./memo');

function parseArgs(argv) {
  const args = { days: 30, json: false, out: null, input: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--days') args.days = Number(argv[++i]) || 30;
    else if (a === '--out') args.out = argv[++i];
    else if (a.startsWith('--days=')) args.days = Number(a.slice(7)) || 30;
    else if (a.startsWith('--out=')) args.out = a.slice(6);
    else if (!a.startsWith('-') && !args.input) args.input = a;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) {
    console.error('Usage: solscope <ticker-or-mint> [--days 30] [--json] [--out memo.md]');
    console.error('Examples: solscope bonk | solscope DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');
    process.exit(2);
  }
  console.error(`Resolving "${args.input}"…`);
  const identity = await resolve(args.input);
  console.error(
    `Token: ${identity.name || identity.mint} (${identity.symbol || 'unlisted'})` +
    (identity.id ? ` · CoinGecko id: ${identity.id}` : ' · not listed on CoinGecko')
  );
  console.error('Fetching CoinGecko + Solana data… (public tier is rate-limited, this takes ~10s)');
  const memo = await buildMemo(identity, { days: args.days });
  const output = args.json ? JSON.stringify(memo, null, 2) : renderMarkdown(memo);
  if (args.out) {
    fs.writeFileSync(args.out, output);
    console.error(`Memo written to ${args.out}`);
  } else {
    console.log(output);
  }
}

main().catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
