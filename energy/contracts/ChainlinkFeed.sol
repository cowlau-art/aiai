// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Base.sol";

// How Chainlink hands data to a contract: its forwarder checks the network's signatures, then calls onReport.
interface IERC165 {
    function supportsInterface(bytes4 id) external view returns (bool);
}

interface IReceiver is IERC165 {
    function onReport(bytes calldata metadata, bytes calldata report) external;
}

// Power prices delivered by a Chainlink network. The workflow in energy/chainlink fetches them from the grid operator.
//
// The network makes sure the price arrives as published. It can't know whether the published price is right, and
// grid operators do fix mistakes. California's tariff gives CAISO three business days to correct a day-ahead price.
// So a price here can still be replaced until `wait` seconds after its hour. Then it's final and nothing can move it.
contract ChainlinkFeed is IFeed, IReceiver {
    address public immutable forwarder; // Chainlink's contract, different on each blockchain
    address public immutable workflowOwner; // anyone can run a workflow through the forwarder, so check whose it is
    uint256 public immutable wait;
    int256 public immutable lowest; // prices outside these limits are refused, and people have to look
    int256 public immutable highest;
    uint256 public immutable series; // this contract answers for one price
    IFeed public immutable other; // anything else, such as a meter, comes from here

    struct Price {
        int128 value;
        uint64 askedAt; // when the workflow asked the grid operator
        bool known;
    }
    mapping(uint256 => Price) public prices;

    event Priced(uint256 indexed hour, int256 value);
    event Corrected(uint256 indexed hour, int256 from, int256 to);
    event TooLate(uint256 indexed hour, int256 value); // a correction that came after the price was final

    constructor(address forwarder_, address workflowOwner_, uint256 series_, address other_, uint256 wait_, int256 lowest_, int256 highest_) {
        require(forwarder_ != address(0), "no forwarder");
        require(lowest_ < highest_ && lowest_ > type(int128).min && highest_ < type(int128).max, "bad limits");
        forwarder = forwarder_;
        workflowOwner = workflowOwner_; // zero only for Chainlink's simulator, which doesn't send an owner
        series = series_;
        other = IFeed(other_);
        wait = wait_;
        lowest = lowest_;
        highest = highest_;
    }

    // The report is (first hour, when it was asked, one price for each hour from there).
    function onReport(bytes calldata metadata, bytes calldata report) external {
        require(msg.sender == forwarder, "only the forwarder");
        // The metadata is the workflow's id (32 bytes), its name (10), then its owner (20).
        if (workflowOwner != address(0)) {
            require(metadata.length >= 62 && address(bytes20(metadata[42:62])) == workflowOwner, "not our workflow");
        }
        (uint256 first, uint64 askedAt, int256[] memory values) = abi.decode(report, (uint256, uint64, int256[]));
        for (uint256 i = 0; i < values.length; i++) {
            int256 v = values[i];
            require(v >= lowest && v <= highest, "price out of range");
            uint256 hour = first + i;
            Price storage p = prices[hour];
            if (!p.known) {
                prices[hour] = Price(int128(v), askedAt, true);
                emit Priced(hour, v);
            } else if (p.askedAt < askedAt) {
                // Reports can arrive out of order. An older one never replaces a newer one.
                if (isFinal(hour)) {
                    if (p.value != v) emit TooLate(hour, v);
                    continue;
                }
                if (p.value != v) {
                    emit Corrected(hour, p.value, v);
                    p.value = int128(v);
                }
                p.askedAt = askedAt;
            }
        }
    }

    function isFinal(uint256 hour) public view returns (bool) {
        return block.timestamp >= (hour + 1) * 3600 + wait;
    }

    function read(uint256 series_, uint256 hour) external view returns (int256) {
        if (series_ != series) return other.read(series_, hour);
        require(prices[hour].known && isFinal(hour), "not final");
        return prices[hour].value;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == type(IReceiver).interfaceId || id == type(IERC165).interfaceId;
    }
}
