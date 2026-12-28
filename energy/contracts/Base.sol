// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Units used by every contract in this folder:
//   price   millionths of a dollar per MWh, so $45.20 is 45200000. Prices can be negative, as they are in real markets.
//   energy  kWh
//   money   a 6-decimal dollar token such as USDC
//   hour    hours since 1970, which is block.timestamp / 3600
//
// Not audited. Try it on a test network and have it reviewed before it holds real money.

interface IFeed {
    function read(uint256 series, uint256 hour) external view returns (int256);
}

abstract contract Money {
    address public immutable token;
    uint256 private lock = 1;

    constructor(address token_) {
        require(token_.code.length > 0, "token is not a contract");
        token = token_;
    }

    modifier once() {
        require(lock == 1, "busy");
        lock = 2;
        _;
        lock = 1;
    }

    function _pull(address from, uint256 amount) internal {
        _call(abi.encodeWithSignature("transferFrom(address,address,uint256)", from, address(this), amount));
    }

    function _send(address to, uint256 amount) internal {
        _call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
    }

    // Some dollar tokens return true and some return nothing. Both are fine. False is not.
    function _call(bytes memory data) private {
        (bool ok, bytes memory out) = token.call(data);
        require(ok && (out.length == 0 || abi.decode(out, (bool))), "transfer failed");
    }
}
