// SolScope — Solana JSON-RPC client (public mainnet endpoint).
// Used for the onchain security section of the memo: the mint's
// mint authority (null = no more tokens can ever be minted), freeze
// authority (null = balances cannot be frozen), decimals and supply.
// This is real Solana onchain data, independent of CoinGecko, and it
// satisfies the hackathon's "must use Solana" requirement.
// All calls are read-only and degrade gracefully: if the RPC is
// unreachable the memo notes the section as unavailable instead of
// failing the whole run.

const RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

async function rpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Solana RPC ${res.status} ${method}`);
  const json = await res.json();
  if (json.error) throw new Error(`Solana RPC ${method}: ${json.error.message}`);
  return json.result;
}

// Returns null on any failure so callers can degrade gracefully.
async function mintInfo(mint) {
  try {
    const [account, supply] = await Promise.all([
      rpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]),
      rpc('getTokenSupply', [mint]),
    ]);
    const info = account?.value?.data?.parsed?.info;
    if (!info) return null;
    return {
      mint,
      decimals: info.decimals,
      supply: info.supply, // raw units as string
      supplyUi: supply?.value?.uiAmount,
      mintAuthority: info.mintAuthority ?? null, // null = renounced
      freezeAuthority: info.freezeAuthority ?? null, // null = no freeze
      isInitialized: info.isInitialized,
      owner: account.value.owner,
    };
  } catch {
    return null;
  }
}

module.exports = { RPC_URL, mintInfo };
