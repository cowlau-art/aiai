// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Base.sol";

// An auction for one hour of power. Everyone who trades pays or gets the same price.
//
// Finding that price means sorting every order, which is expensive on a blockchain. So the contract doesn't find it.
// Anyone can work it out elsewhere and hand it in, and the contract checks it with two sums. Only one price passes:
// the lowest price at which nobody willing to pay more is left out.
contract PowerAuction is Money {
    uint256 public constant MAX_ORDERS = 64;
    IFeed public immutable feed;
    uint256 public immutable hour; // the hour of delivery
    uint256 public immutable bond; // dollars per MWh a seller puts down in case it doesn't deliver

    struct Order {
        address who;
        bool buy;
        uint256 limit; // most a buyer pays, or least a seller takes, per MWh
        uint256 mwh;
        uint256 filled;
    }
    Order[] public orders;
    mapping(address => bool) public hasOrder;
    mapping(address => uint256) public credit;

    bool public cleared;
    bool public settled;
    uint256 public price;
    uint256 public volume;

    event Cleared(uint256 price, uint256 volume);
    event Short(address indexed seller, uint256 kwh);

    constructor(address token_, address feed_, uint256 hour_, uint256 bond_) Money(token_) {
        feed = IFeed(feed_);
        hour = hour_;
        bond = bond_;
    }

    // Orders close when the hour begins. Buyers put in the most they could owe. Sellers put in their bond.
    function order(bool buy, uint256 limit, uint256 mwh) external once {
        require(block.timestamp / 3600 < hour, "closed");
        require(!cleared, "already cleared");
        require(!hasOrder[msg.sender], "one order each");
        require(orders.length < MAX_ORDERS, "full");
        require(mwh > 0 && mwh <= 1e6 && limit <= 1e12, "bad order");
        hasOrder[msg.sender] = true;
        orders.push(Order(msg.sender, buy, limit, mwh, 0));
        _pull(msg.sender, (buy ? limit : bond) * mwh);
    }

    function clear(uint256 p) external {
        require(block.timestamp / 3600 >= hour, "still open");
        require(!cleared, "already cleared");
        uint256 above; // MWh wanted by buyers who would pay more than p
        uint256 demand; // MWh wanted at p or more
        uint256 below; // MWh offered by sellers who would take less than p
        uint256 supply; // MWh offered at p or less
        uint256 n = orders.length;
        for (uint256 i = 0; i < n; i++) {
            Order storage o = orders[i];
            if (o.buy) {
                if (o.limit > p) above += o.mwh;
                if (o.limit >= p) demand += o.mwh;
            } else {
                if (o.limit < p) below += o.mwh;
                if (o.limit <= p) supply += o.mwh;
            }
        }
        require(above <= supply, "price too low"); // someone who'd pay more would miss out
        require(demand > below || p == 0, "price too high"); // a lower price would also work
        cleared = true;
        price = p;
        volume = demand < supply ? demand : supply;
        emit Cleared(p, volume);

        // Better orders fill first. Orders exactly at the price share what's left, earliest first.
        uint256 buyLeft = volume - above;
        uint256 sellLeft = volume - below;
        for (uint256 i = 0; i < n; i++) {
            Order storage o = orders[i];
            uint256 fill;
            if (o.buy ? o.limit > p : o.limit < p) {
                fill = o.mwh;
            } else if (o.limit == p) {
                uint256 left = o.buy ? buyLeft : sellLeft;
                fill = o.mwh < left ? o.mwh : left;
                if (o.buy) buyLeft -= fill;
                else sellLeft -= fill;
            }
            o.filled = fill;
            credit[o.who] += o.buy ? o.limit * o.mwh - p * fill : bond * (o.mwh - fill);
        }
    }

    // After the hour, meters decide who delivered. A seller is paid for what it delivered. For what it didn't, it loses
    // the price and the bond, and the buyers share that by how much they bought. A seller's meter is its own address.
    function settle() external {
        require(cleared, "not cleared");
        require(!settled, "already settled");
        settled = true;
        uint256 n = orders.length;
        uint256 pot;
        for (uint256 i = 0; i < n; i++) {
            Order storage o = orders[i];
            if (o.buy || o.filled == 0) continue;
            int256 m = feed.read(uint256(uint160(o.who)), hour);
            uint256 want = o.filled * 1000;
            uint256 got = m <= 0 ? 0 : uint256(m) < want ? uint256(m) : want;
            uint256 all = (price + bond) * o.filled;
            uint256 earned = ((price + bond) * got) / 1000;
            credit[o.who] += earned;
            pot += all - earned;
            if (got < want) emit Short(o.who, want - got);
        }
        uint256 seen;
        for (uint256 i = 0; i < n; i++) {
            Order storage o = orders[i];
            if (!o.buy || o.filled == 0) continue;
            // Taking the difference of running totals means the shares add up to the pot exactly, with nothing stranded.
            credit[o.who] += (pot * (seen + o.filled)) / volume - (pot * seen) / volume;
            seen += o.filled;
        }
    }

    function withdraw() external once {
        uint256 amount = credit[msg.sender];
        require(amount > 0, "nothing due");
        credit[msg.sender] = 0;
        _send(msg.sender, amount);
    }
}
