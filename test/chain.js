// Compiles Solidity and runs it on an in-memory Ethereum virtual machine. Shared by the energy tests.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import solc from 'solc';
import { VM } from '@ethereumjs/vm';
import { Common, Hardfork } from '@ethereumjs/common';
import { Address, bytesToHex, hexToBytes } from '@ethereumjs/util';
import { AbiCoder, Interface } from 'ethers';

export function compileAll(sources) {
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: Object.fromEntries(Object.entries(sources).map(([k, content]) => [k, { content }])),
        settings: {
          evmVersion: 'paris',
          optimizer: { enabled: true, runs: 200 },
          outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
        },
      }),
    ),
  );
  assert.deepEqual(
    (out.errors || []).map(e => e.formattedMessage),
    [],
  ); // warnings count as failures too
  return Object.fromEntries(
    Object.values(out.contracts).flatMap(f =>
      Object.entries(f).map(([k, c]) => [
        k,
        {
          iface: new Interface(c.abi),
          code: '0x' + c.evm.bytecode.object,
          size: c.evm.deployedBytecode.object.length / 2,
        },
      ]),
    ),
  );
}
const dir = new URL('../energy/contracts/', import.meta.url);
export const energySources = () =>
  Object.fromEntries(
    readdirSync(dir)
      .filter(f => f.endsWith('.sol'))
      .map(f => [f, readFileSync(new URL(f, dir), 'utf8')]),
  );
export const at = n => '0x' + (0x1000 + n).toString(16).padStart(40, '0');

export async function chain(hour) {
  const vm = await VM.create({ common: new Common({ chain: 'mainnet', hardfork: Hardfork.Paris }) });
  const c = {
    now: hour * 3600,
    gas: 0n,
    async raw(from, to, data, value = 0n) {
      const r = await vm.evm.runCall({
        caller: Address.fromString(from),
        origin: Address.fromString(from),
        to: to && Address.fromString(to),
        data: hexToBytes(data),
        value,
        gasLimit: 30_000_000n,
        block: {
          header: {
            number: 1n,
            cliqueSigner: () => Address.zero(),
            coinbase: Address.zero(),
            timestamp: BigInt(c.now),
            difficulty: 0n,
            prevRandao: new Uint8Array(32),
            gasLimit: 30_000_000n,
            baseFeePerGas: 0n,
            getBlobGasPrice: () => 1n,
          },
        },
      });
      const e = r.execResult,
        ret = bytesToHex(e.returnValue);
      c.gas = e.executionGasUsed;
      if (e.exceptionError)
        return {
          ok: false,
          why: ret.startsWith('0x08c379a0')
            ? AbiCoder.defaultAbiCoder().decode(['string'], '0x' + ret.slice(10))[0]
            : String(e.exceptionError.error),
        };
      return { ok: true, ret, address: r.createdAddress?.toString() };
    },
    async deploy(from, art, args = []) {
      const r = await c.raw(from, null, art.code + art.iface.encodeDeploy(args).slice(2));
      if (!r.ok) throw Error('deploy: ' + r.why);
      return { address: r.address, iface: art.iface };
    },
    call: (from, k, fn, args = [], value = 0n) => c.raw(from, k.address, k.iface.encodeFunctionData(fn, args), value),
    async fundEth(a) {
      const { Account } = await import('@ethereumjs/util');
      await vm.stateManager.putAccount(Address.fromString(a), Account.fromAccountData({ balance: 10n ** 40n }));
    },
    async eth(a) {
      return (await vm.stateManager.getAccount(Address.fromString(a)))?.balance ?? 0n;
    },
    async view(k, fn, args = []) {
      const r = await c.call(at(0), k, fn, args);
      assert.ok(r.ok, `${fn}: ${r.why}`);
      return k.iface.decodeFunctionResult(fn, r.ret)[0];
    },
  };
  return c;
}
