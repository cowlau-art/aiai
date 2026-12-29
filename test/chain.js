// Compiles Solidity and runs it on an in-memory Ethereum virtual machine. Shared by every test that needs one.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import solc from 'solc';
import { VM } from '@ethereumjs/vm';
import { Common, Hardfork } from '@ethereumjs/common';
import { Account, Address, bytesToHex, hexToBytes } from '@ethereumjs/util';
import { AbiCoder, Interface } from 'ethers';

const GAS_LIMIT = 30_000_000n;
const ERROR_SELECTOR = '0x08c379a0'; // Error(string), which is what a failed require() sends back

// Compiles { file name: source } and returns { contract name: { iface, code, size } }.
export function compileAll(sources) {
  const input = {
    language: 'Solidity',
    sources: Object.fromEntries(Object.entries(sources).map(([file, content]) => [file, { content }])),
    settings: {
      evmVersion: 'paris',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const problems = (output.errors || []).map(error => error.formattedMessage);
  assert.deepEqual(problems, []); // warnings count as failures too
  const contracts = {};
  for (const file of Object.values(output.contracts))
    for (const [name, { abi, evm }] of Object.entries(file))
      contracts[name] = {
        iface: new Interface(abi),
        code: '0x' + evm.bytecode.object,
        size: evm.deployedBytecode.object.length / 2,
      };
  return contracts;
}
const read = url => readFileSync(url, 'utf8');
export const testContract = file => read(new URL(`./contracts/${file}`, import.meta.url));
export function energySources() {
  const folder = new URL('../energy/contracts/', import.meta.url);
  const files = readdirSync(folder).filter(file => file.endsWith('.sol'));
  return Object.fromEntries(files.map(file => [file, read(new URL(file, folder))]));
}

// The address of made-up person number n.
export const at = n => '0x' + (0x1000 + n).toString(16).padStart(40, '0');

export async function startChain(hour) {
  const vm = await VM.create({ common: new Common({ chain: 'mainnet', hardfork: Hardfork.Paris }) });
  const chain = {
    now: hour * 3600,
    gas: 0n, // what the last call used
    async raw(from, to, data, value = 0n) {
      const result = await vm.evm.runCall({
        caller: Address.fromString(from),
        origin: Address.fromString(from),
        to: to && Address.fromString(to),
        data: hexToBytes(data),
        value,
        gasLimit: GAS_LIMIT,
        block: {
          header: {
            number: 1n,
            cliqueSigner: () => Address.zero(),
            coinbase: Address.zero(),
            timestamp: BigInt(chain.now),
            difficulty: 0n,
            prevRandao: new Uint8Array(32),
            gasLimit: GAS_LIMIT,
            baseFeePerGas: 0n,
            getBlobGasPrice: () => 1n,
          },
        },
      });
      const { returnValue, executionGasUsed, exceptionError } = result.execResult;
      const returned = bytesToHex(returnValue);
      chain.gas = executionGasUsed;
      if (!exceptionError) return { ok: true, returned, address: result.createdAddress?.toString() };
      const why = returned.startsWith(ERROR_SELECTOR)
        ? AbiCoder.defaultAbiCoder().decode(['string'], '0x' + returned.slice(10))[0]
        : String(exceptionError.error);
      return { ok: false, why };
    },
    async deploy(from, { iface, code }, args = []) {
      const result = await chain.raw(from, null, code + iface.encodeDeploy(args).slice(2));
      if (!result.ok) throw Error('deploy: ' + result.why);
      return { address: result.address, iface };
    },
    call: (from, contract, fn, args = [], value = 0n) =>
      chain.raw(from, contract.address, contract.iface.encodeFunctionData(fn, args), value),
    async view(contract, fn, args = []) {
      const result = await chain.call(at(0), contract, fn, args);
      assert.ok(result.ok, `${fn}: ${result.why}`);
      return contract.iface.decodeFunctionResult(fn, result.returned)[0];
    },
    setEther: (address, wei) =>
      vm.stateManager.putAccount(Address.fromString(address), Account.fromAccountData({ balance: wei })),
    async etherOf(address) {
      const account = await vm.stateManager.getAccount(Address.fromString(address));
      return account?.balance ?? 0n;
    },
  };
  return chain;
}
