#!/usr/bin/env bash
# SolScope demo — runs the due-diligence agent on BONK and prints the memo.
# No API key needed (public CoinGecko tier). With COINGECKO_API_KEY set, the
# onchain pools and top-holders sections are populated too.
set -e
cd "$(dirname "$0")"
echo "=== SolScope — Solana Token Due-Diligence Agent ==="
echo "Token: bonk (Bonk)"
echo ""
node src/cli.js bonk
