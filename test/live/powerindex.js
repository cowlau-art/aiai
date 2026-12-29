// Builds a throwaway contract that reads PowerIndex's live test-network prices through energy/contracts/PowerIndexFeed.sol.
// Send the hex to any Sepolia node with eth_call and no "to". Nothing is deployed and it costs nothing. The answer is four
// numbers: Stockholm on March 28, 2026, the last hour of March 27, the first hour of March 28, and -1 for a day never published.
//     node test/live/powerindex.js
import { compileAll, energySources } from '../chain.js';
import fs from 'node:fs';
const src = energySources();
const h = (d, hh) => Date.UTC(2026, 2, d, hh) / 36e5;
src['Probe.sol'] = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20; import "./PowerIndexFeed.sol";
contract Probe { constructor() { string[] memory a = new string[](1); a[0] = "SE3"; PowerIndexFeed f = new PowerIndexFeed(0x215BffcdbAD4B09bdF2Dc63c375E6DeE81fEb907, a, address(0)); uint256 s = f.areaSeries("SE3");
int256[] memory v = new int256[](4); v[0]=f.read(s,${h(28, 12)}); v[1]=f.read(s,${h(27, 22)}); v[2]=f.read(s,${h(27, 23)}); try f.read(s,${h(29, 12)}) returns(int256 x){v[3]=x;} catch Error(string memory r){ require(keccak256(bytes(r))==keccak256("not final")); v[3]=-1; }
bytes memory o=abi.encode(v); assembly { return(add(o,32), mload(o)) } } }`;
fs.writeFileSync(new URL('./powerindex-probe.hex', import.meta.url), compileAll(src).Probe.code);
