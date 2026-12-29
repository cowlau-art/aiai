// A small model of a Chainlink network, for the demo. For a fact, each node looks it up and enough of them have to give the
// same answer. For a price, nodes give slightly different numbers and the middle one wins.
export const NODES = 7;

// The network can lose up to a third of its nodes. This is how many have to match.
export const quorum = nodes => Math.floor((nodes + Math.floor((nodes - 1) / 3)) / 2) + 1;

const nodes = Array.from({ length: NODES }, (_, i) => i);

// `other` is the wrong answer: what liars say, or what every honest node reads if their source is wrong.
export function fact(truth, other, { liars = 0, wrongSource = false } = {}) {
  const honest = wrongSource ? other : truth;
  const lie = wrongSource ? truth : other;
  const says = nodes.map(i => (i < liars ? lie : honest));
  const agreed = says.find(answer => says.filter(said => said === answer).length >= quorum(NODES));
  return { says, lied: nodes.map(i => i < liars), value: agreed ?? null };
}

export function price(real, { liars = 0 } = {}) {
  const spread = i => 1 + (i - 3) * 0.0002; // honest nodes land within 0.06% of the real price
  const says = nodes.map(i => (i < liars ? 1 : Math.round(real * spread(i) * 100) / 100));
  const value = [...says].sort((a, b) => a - b)[Math.floor(NODES / 2)];
  return { says, lied: nodes.map(i => i < liars), value };
}

// Chainlink's real ETH price, read straight from its public feed on the Sepolia test network.
const FEED = '0x694AA1769357215DE4FAC081bf1f309aDC325306';
const LATEST_ROUND_DATA = '0xfeaf968c'; // the selector of latestRoundData()
export async function livePrice() {
  const response = await fetch('https://ethereum-sepolia-rpc.publicnode.com', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: FEED, data: LATEST_ROUND_DATA }, 'latest'],
    }),
  });
  const hex = (await response.json()).result.slice(2);
  // The answer is (roundId, answer, startedAt, updatedAt, answeredInRound), 32 bytes each.
  const word = i => Number(BigInt('0x' + hex.slice(i * 64, i * 64 + 64)));
  return { price: word(1) / 1e8, at: word(3) };
}
