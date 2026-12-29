// A Chainlink workflow. Once a day, every node in the network downloads California's power prices for itself. If enough
// of them get the same prices, the network signs those and writes them to ChainlinkFeed.sol.
//
// It asks for the past few days again each time, so the contract hears about corrections before a price becomes final.
import {
  consensusIdenticalAggregation,
  CronCapability,
  EVMClient,
  getNetwork,
  handler,
  HTTPClient,
  type HTTPSendRequester,
  ok,
  prepareReportRequest,
  Runner,
  type Runtime,
  TxStatus,
} from '@chainlink/cre-sdk';
import { type Address, encodeAbiParameters, parseAbiParameters } from 'viem';
import { prices, url } from './caiso';

export type Config = {
  schedule: string;
  node: string;
  daysBack: number;
  chain: string;
  feed: Address;
  gasLimit: string;
};

// Runs on each node separately. CAISO stamps the time into the file it sends, so two downloads are never identical
// byte for byte. The nodes have to compare the prices inside, not the files.
const download = (http: HTTPSendRequester, node: string, from: number, to: number): string => {
  const answer = http.sendRequest({ url: url(node, from, to), method: 'GET', timeout: '10s' }).result();
  if (!ok(answer)) throw new Error(`CAISO answered ${answer.statusCode}`);
  return prices(answer.body, node, from, to).join();
};

export const run = (runtime: Runtime<Config>): string => {
  const { node, daysBack, chain, feed, gasLimit } = runtime.config;
  const now = Math.floor(runtime.now().getTime() / 1000); // the network's agreed time, the same on every node
  const today = Math.floor(now / 86400) * 24;
  const from = today - daysBack * 24;
  const to = today + 56; // the end of tomorrow in California. CAISO publishes tomorrow's prices around 1 pm.
  const agreed = new HTTPClient()
    .sendRequest(runtime, download, consensusIdenticalAggregation<string>())(node, from, to)
    .result();
  if (!agreed) throw new Error('CAISO has no prices for those hours');
  const values = agreed.split(',').map(BigInt);

  const network = getNetwork({ chainFamily: 'evm', chainSelectorName: chain });
  if (!network) throw new Error(`no such blockchain: ${chain}`);
  const report = runtime
    .report(
      prepareReportRequest(
        encodeAbiParameters(parseAbiParameters('uint256 first, uint64 askedAt, int256[] prices'), [
          BigInt(from),
          BigInt(now),
          values,
        ]),
      ),
    )
    .result();
  const sent = new EVMClient(network.chainSelector.selector)
    .writeReport(runtime, { receiver: feed, report, gasConfig: { gasLimit } })
    .result();
  if (sent.txStatus !== TxStatus.SUCCESS) throw new Error(`the write failed: ${sent.errorMessage || sent.txStatus}`);
  runtime.log(`Wrote ${values.length} hourly prices for ${node}`);
  return `${values.length} prices`;
};

export const workflow = (config: Config) => [handler(new CronCapability().trigger({ schedule: config.schedule }), run)];

export async function main() {
  const runner = await Runner.newRunner<Config>();
  await runner.run(workflow);
}
