// The Solidity that the kinds in this folder share: the header, the constructor, Chainlink's checks and moving money.
import { seconds, sayDuration } from '../units.js';
import { sayDollars } from '../shared.js';

export const REPORT_INTERFACE = `
// How Chainlink hands a fact to a contract: its forwarder checks the network's signatures, then calls onReport.
interface IReceiver {
    function onReport(bytes calldata metadata, bytes calldata report) external;
}
`;
export const REPORT_ADDRESSES = `    address public immutable forwarder; // Chainlink's contract, different on each blockchain
    address public immutable workflowOwner; // anyone can send through the forwarder, so check whose workflow it is
`;
export const REPORT_SETUP = `        require(forwarder_ != address(0) && workflowOwner_ != address(0), "bad address");
        forwarder = forwarder_;
        workflowOwner = workflowOwner_;
`;
export const REPORT_FUNCTIONS = `
    // The metadata is the workflow's id (32 bytes), its name (10), then its owner (20).
    function _fromChainlink(bytes calldata metadata) private view {
        require(msg.sender == forwarder, "only Chainlink");
        require(metadata.length >= 62 && address(bytes20(metadata[42:62])) == workflowOwner, "not our workflow");
    }

    // Chainlink's forwarder asks this before it delivers.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == type(IReceiver).interfaceId || id == 0x01ffc9a7;
    }
`;

const PRICE_INTERFACE = `
// Chainlink's public price feeds all answer this one question.
interface IPriceFeed {
    function latestRoundData() external view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}
`;
const PRICE_ADDRESSES = `    IPriceFeed public immutable feed; // Chainlink ETH / USD, 8 decimals. On Sepolia: 0x694AA1769357215DE4FAC081bf1f309aDC325306
    uint256 public constant PRICE_AGE = 10800; // 3 hours, in seconds. An older price is refused
`;
const PRICE_FUNCTION = `
    // The latest price from Chainlink. A missing or old price stops the deal instead of guessing.
    function _price() private view returns (uint256) {
        (, int256 answer, , uint256 updatedAt, ) = feed.latestRoundData();
        require(answer > 0, "no price");
        require(block.timestamp < updatedAt + PRICE_AGE, "old price");
        return uint256(answer);
    }
`;

const TOKEN_ADDRESS = '    address public immutable token; // a 6-decimal dollar token such as USDC\n';
const TOKEN_SETUP = `        require(token_.code.length > 0, "token is not a contract");
        token = token_;
`;
const TOKEN_FUNCTIONS = `
    function _take(uint256 amount) private {
        _call(abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, address(this), amount));
    }

    function _send(address to, uint256 amount) private {
        _call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
    }

    // Works with tokens that return true and with older ones that return nothing.
    function _call(bytes memory data) private {
        (bool ok, bytes memory result) = token.call(data);
        require(ok && (result.length == 0 || abi.decode(result, (bool))), "transfer failed");
    }
`;
const ETH_FUNCTION = `
    function _sendEth(address to, uint256 amount) private {
        (bool ok, ) = to.call{value: amount}("");
        require(ok, "transfer failed");
    }
`;

// Constants are [name, value, comment, type]. These two make the common ones.
export const moneyConstant = (name, amount) => [name, amount, sayDollars(amount)];
export const timeConstant = (name, duration) => [name, seconds(duration), sayDuration(duration) + ', in seconds'];

function withdrawFunction(hasDollars, hasEth) {
  if (!hasDollars && !hasEth) return '';
  const lines = [];
  if (hasDollars) lines.push('uint256 dollars = owed[msg.sender];');
  if (hasEth) lines.push('uint256 coins = owedEth[msg.sender];');
  const due = hasDollars && hasEth ? 'dollars + coins' : hasDollars ? 'dollars' : 'coins';
  lines.push(`require(${due} > 0, "nothing due");`);
  if (hasDollars) lines.push('owed[msg.sender] = 0;');
  if (hasEth) lines.push('owedEth[msg.sender] = 0;');
  if (hasDollars) lines.push(`${hasEth ? 'if (dollars > 0) ' : ''}_send(msg.sender, dollars);`);
  if (hasEth) lines.push(`${hasDollars ? 'if (coins > 0) ' : ''}_sendEth(msg.sender, coins);`);
  return `
    // Each person takes their own money out. If one person's wallet refuses it, nobody else gets stuck.
    function withdraw() external {
${lines.map(line => `        ${line}\n`).join('')}    }
`;
}

const listSetup = ([name, members]) => `        for (uint256 i = 0; i < ${members.length}; i++) {
            require(${name}_[i] != address(0), "bad address");
            for (uint256 k = 0; k < i; k++) require(${name}_[k] != ${name}_[i], "same person twice");
        }
        ${name} = ${name}_;
`;

// Puts a contract together.
//   people  [variable, who it is, true if it can change later]
//   lists   [variable, who's in it], for groups such as voters
//   uses    which shared parts to include: usd, eth, owed, owedEth, price, report
export function contract(name, { clean, comment, constants, people, lists = [], state, setup = '', body, uses = [] }) {
  const includeIf = (part, code) => (uses.includes(part) ? code : '');
  const parameters = [
    ...people.map(([variable]) => `address ${variable}_`),
    ...lists.map(([variable, members]) => `address[${members.length}] memory ${variable}_`),
    ...(uses.includes('usd') ? ['address token_'] : []),
    ...(uses.includes('price') ? ['address feed_'] : []),
    ...(uses.includes('report') ? ['address forwarder_', 'address workflowOwner_'] : []),
  ];
  const constantLines = constants.map(
    ([variable, value, note, type = 'uint256']) =>
      `    ${type} public constant ${variable} = ${value};${note ? ` // ${clean(note)}` : ''}`,
  );
  const peopleLines = people.map(
    ([variable, who, canChange]) => `    address public ${canChange ? '' : 'immutable '}${variable}; // ${clean(who)}`,
  );
  const listLines = lists.map(
    ([variable, members]) => `    address[${members.length}] public ${variable}; // ${members.map(clean).join(', ')}\n`,
  );
  const addressChecks = people.map(([variable]) => `${variable}_ != address(0)`).join(' && ') || 'true';

  return `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

${comment}
//
// Generated by aiAI. Not audited. Try it on a test network and have it reviewed before it holds real money.
${includeIf('price', PRICE_INTERFACE)}${includeIf('report', REPORT_INTERFACE)}
contract ${name}${includeIf('report', ' is IReceiver')} {
${constantLines.join('\n')}
${peopleLines.join('\n')}
${listLines.join('')}${includeIf('usd', TOKEN_ADDRESS)}${includeIf('price', PRICE_ADDRESSES)}${includeIf('report', REPORT_ADDRESSES)}
${state.replace(/^\n+|\n+$/g, '')}
${includeIf('owed', '    mapping(address => uint256) public owed; // dollars ready to be taken out\n')}${includeIf('owedEth', '    mapping(address => uint256) public owedEth; // ETH ready to be taken out\n')}
    constructor(${parameters.join(', ')}) {
        require(${addressChecks}, "bad address");
${people.map(([variable]) => `        ${variable} = ${variable}_;\n`).join('')}${lists.map(listSetup).join('')}${includeIf('usd', TOKEN_SETUP)}${includeIf('price', '        feed = IPriceFeed(feed_);\n')}${includeIf('report', REPORT_SETUP)}${setup}    }
${body.replace(/\n+$/, '')}
${includeIf('report', REPORT_FUNCTIONS)}${includeIf('price', PRICE_FUNCTION)}${withdrawFunction(uses.includes('owed'), uses.includes('owedEth'))}${includeIf('usd', TOKEN_FUNCTIONS)}${uses.includes('eth') || uses.includes('owedEth') ? ETH_FUNCTION : ''}}
`;
}
