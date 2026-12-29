// A small model of a Chainlink network, for the demo. For a fact, each node looks it up and enough of them have to give the
// same answer. For a price, nodes give slightly different numbers and the middle one wins.
export const NODES = 7;
export const quorum = n => Math.floor((n + Math.floor((n - 1) / 3)) / 2) + 1;
export function fact(truth, other, { liars = 0, wrongSource = false } = {}) {
  const honest = wrongSource ? other : truth,
    lie = wrongSource ? truth : other,
    says = Array.from({ length: NODES }, (_, i) => (i < liars ? lie : honest));
  const value = says.find(v => says.filter(x => x === v).length >= quorum(NODES));
  return { says, lied: says.map((_, i) => i < liars), value: value === undefined ? null : value };
}
export function price(real, { liars = 0 } = {}) {
  const says = Array.from({ length: NODES }, (_, i) =>
      i < liars ? 1 : Math.round(real * (1 + (i - 3) * 0.0002) * 100) / 100,
    ),
    value = [...says].sort((a, b) => a - b)[Math.floor(NODES / 2)];
  return { says, lied: says.map((_, i) => i < liars), value };
}
// Chainlink's real ETH price, read straight from its public feed on the Sepolia test network.
export const FEED = '0x694AA1769357215DE4FAC081bf1f309aDC325306';
export async function livePrice() {
  const r = await fetch('https://ethereum-sepolia-rpc.publicnode.com', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to: FEED, data: '0xfeaf968c' }, 'latest'],
      }),
    }),
    hex = (await r.json()).result.slice(2),
    word = i => BigInt('0x' + hex.slice(i * 64, i * 64 + 64));
  return { price: Number(word(1)) / 1e8, at: Number(word(3)) };
}
