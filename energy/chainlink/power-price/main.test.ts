// Runs the workflow in Chainlink's test kit, on answers saved from CAISO on December 28, 2026.
import { describe, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { TxStatus } from '@chainlink/cre-sdk';
import { EvmMock, HttpActionsMock, newTestRuntime, REPORT_METADATA_HEADER_LENGTH, test } from '@chainlink/cre-sdk/test';
import { bytesToHex, decodeAbiParameters, parseAbiParameters } from 'viem';
import { micros, prices, url } from './caiso';
import { type Config, run } from './main';

const file = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/${name}.zip`, import.meta.url)));
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const NODE = 'TH_SP15_GEN-APND',
  FEED = '0x00000000000000000000000000000000000a1a1a',
  OCT1 = Date.UTC(2026, 9, 1, 7) / 3600e3;
const config: Config = {
  schedule: '0 30 22 * * *',
  node: NODE,
  daysBack: 1,
  chain: 'ethereum-testnet-sepolia',
  feed: FEED,
  gasLimit: '8000000',
};

describe('reading CAISO', () => {
  test('gets every hour, matching the year of data on the site', () => {
    const got = prices(file('october'), NODE, OCT1, OCT1 + 200);
    const year = JSON.parse(readFileSync(new URL('../../caiso.json', import.meta.url), 'utf8')),
      all = year.priceSP15.split(',').map(Number),
      at = OCT1 - Date.parse(year.start) / 3600e3;
    expect(got.length).toBe(144);
    got.forEach((p, i) => expect(Math.round(Number(p) / 1e4)).toBe(all[at + i]));
  });
  test('two downloads differ as files and agree on prices', () => {
    expect(base64(file('october'))).not.toBe(base64(file('october-again')));
    expect(prices(file('october'), NODE, OCT1, OCT1 + 200)).toEqual(
      prices(file('october-again'), NODE, OCT1, OCT1 + 200),
    );
  });
  test('stops at the first missing hour, and never returns more than it asked for', () => {
    expect(prices(file('october'), NODE, OCT1, OCT1 + 5).length).toBe(5);
    expect(prices(file('october'), NODE, OCT1 + 140, OCT1 + 200).length).toBe(4);
    expect(prices(file('october'), NODE, OCT1 - 1, OCT1 + 200)).toEqual([]);
  });
  test('says so when CAISO has nothing, even though the file is named .csv', () => {
    expect(() => prices(file('not-published'), NODE, OCT1, OCT1 + 200)).toThrow(
      'No data returned for the specified selection',
    );
  });
  test('reads prices digit by digit', () => {
    expect([micros('47.23799'), micros('-0.5'), micros('-40'), micros('0'), micros('228.9612345')]).toEqual([
      47237990n,
      -500000n,
      -40000000n,
      0n,
      228961234n,
    ]);
    for (const bad of ['', 'NaN', '1e3', '1,000']) expect(() => micros(bad)).toThrow('not a price');
  });
  test('asks for the right hours', () => {
    expect(url(NODE, OCT1, OCT1 + 24)).toEndWith('startdatetime=20261001T07:00-0000&enddatetime=20261002T07:00-0000');
  });
});

describe('the workflow', () => {
  const start = (body: Uint8Array, status = 200) => {
    const asked: string[] = [],
      wrote: Uint8Array[] = [];
    HttpActionsMock.testInstance().sendRequest = q => {
      asked.push(q.url);
      return { statusCode: status, body: base64(body) };
    };
    const evm = EvmMock.testInstance(16015286601757825753n);
    evm.writeReport = q => {
      expect(bytesToHex(q.receiver)).toBe(FEED);
      wrote.push(q.report!.rawReport);
      return { txStatus: 'TX_STATUS_SUCCESS' };
    };
    return {
      asked,
      wrote,
      evm,
      runtime: newTestRuntime(null, { timeProvider: () => Date.UTC(2026, 9, 3, 22, 30) }, config),
    };
  };
  test('writes the prices the contract expects', () => {
    const t = start(file('october'));
    expect(run(t.runtime)).toBe('80 prices');
    expect(t.asked).toEqual([url(NODE, OCT1 + 17, OCT1 + 97)]);
    const [first, askedAt, values] = decodeAbiParameters(
      parseAbiParameters('uint256, uint64, int256[]'),
      bytesToHex(t.wrote[0].slice(REPORT_METADATA_HEADER_LENGTH)),
    );
    expect(first).toBe(BigInt(OCT1 + 17));
    expect(askedAt).toBe(BigInt(Date.UTC(2026, 9, 3, 22, 30) / 1000));
    expect([...values]).toEqual(prices(file('october'), NODE, OCT1 + 17, OCT1 + 97));
  });
  test('writes nothing when CAISO is down or has no prices', () => {
    let t = start(file('october'), 503);
    expect(() => run(t.runtime)).toThrow();
    expect(t.wrote.length).toBe(0);
    t = start(file('not-published'));
    expect(() => run(t.runtime)).toThrow();
    expect(t.wrote.length).toBe(0);
  });
  test('reports a failed write', () => {
    const t = start(file('october'));
    t.evm.writeReport = () => ({ txStatus: 'TX_STATUS_REVERTED', errorMessage: 'price out of range' });
    expect(() => run(t.runtime)).toThrow('price out of range');
  });
});
