// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Base.sol";

// Pays a big power user, such as a data center, to use less when the grid is tight.
//
// "Less" needs something to compare against. The baseline here is what the site used in the same hour of the day,
// averaged over its last ten days without an event. That's the same idea as the ten-in-ten baselines grid operators use.
contract FlexContract is Money {
    struct Terms {
        address grid;
        address site;
        address feed;
        uint256 meterSeries;
        uint256 kw; // how much the site promises to drop
        uint256 rate; // dollars per MWh it drops
        uint256 penalty; // dollars per MWh it promised and didn't drop
        uint256 maxHours; // most hours the grid can call
        uint256 notice; // seconds of warning
        uint256 lastHour; // the agreement covers hours up to and including this one
    }
    Terms public terms;
    uint256 public constant DAYS = 10;
    uint256 public constant LOOK_BACK = 30;

    bool[2] public joined;
    mapping(uint256 => bool) public called;
    mapping(uint256 => bool) public settled;
    uint256 public callCount;
    uint256 public open; // called hours not settled yet
    uint256 public budget;
    uint256 public deposit;
    mapping(address => uint256) public credit;

    event Called(uint256 indexed hour);
    event Settled(uint256 indexed hour, uint256 baseline, uint256 used, uint256 dropped, uint256 earned, uint256 fined);

    constructor(address token_, Terms memory t) Money(token_) {
        require(t.grid != t.site && t.grid != address(0) && t.site != address(0), "bad parties");
        require(t.kw > 0 && t.maxHours > 0 && t.maxHours <= 200, "bad terms");
        terms = t;
    }

    // The grid puts in the most it could owe. The site puts in the most it could be fined.
    function join() external once {
        require(msg.sender == terms.grid || msg.sender == terms.site, "only the two sides");
        uint256 me = msg.sender == terms.grid ? 0 : 1;
        require(!joined[me], "already joined");
        joined[me] = true;
        uint256 amount = (terms.kw * terms.maxHours * (me == 0 ? terms.rate : terms.penalty)) / 1000;
        if (me == 0) budget = amount;
        else deposit = amount;
        _pull(msg.sender, amount);
    }

    function call(uint256 hour) external {
        require(msg.sender == terms.grid, "only the grid");
        require(joined[0] && joined[1], "not started");
        require(hour <= terms.lastHour, "after the end");
        require(hour * 3600 >= block.timestamp + terms.notice, "not enough notice");
        require(!called[hour], "already called");
        require(callCount < terms.maxHours, "no hours left");
        called[hour] = true;
        callCount++;
        open++;
        emit Called(hour);
    }

    function baseline(uint256 hour) public view returns (uint256) {
        uint256 sum;
        uint256 found;
        for (uint256 d = 1; d <= LOOK_BACK && found < DAYS; d++) {
            uint256 h = hour - d * 24;
            if (called[h]) continue; // an event day would drag the baseline down
            int256 m = IFeed(terms.feed).read(terms.meterSeries, h);
            sum += m > 0 ? uint256(m) : 0;
            found++;
        }
        require(found == DAYS, "not enough history");
        return sum / DAYS;
    }

    // Anyone can settle an hour once its meter reading is final.
    function settle(uint256 hour) external {
        require(called[hour], "not called");
        require(!settled[hour], "already settled");
        int256 m = IFeed(terms.feed).read(terms.meterSeries, hour);
        uint256 used = m > 0 ? uint256(m) : 0;
        uint256 base = baseline(hour);
        settled[hour] = true;
        open--;
        uint256 dropped = base > used ? base - used : 0;
        if (dropped > terms.kw) dropped = terms.kw; // no extra pay for more than was promised
        uint256 earned = (dropped * terms.rate) / 1000;
        uint256 fined = ((terms.kw - dropped) * terms.penalty) / 1000;
        budget -= earned;
        deposit -= fined;
        credit[terms.site] += earned;
        credit[terms.grid] += fined;
        emit Settled(hour, base, used, dropped, earned, fined);
    }

    // When the agreement is over and every called hour is settled, what's left goes back.
    function finish() external {
        require(block.timestamp / 3600 > terms.lastHour, "not over");
        require(open == 0, "hours still open");
        uint256 b = budget;
        uint256 d = deposit;
        require(b + d > 0, "nothing left");
        budget = 0;
        deposit = 0;
        credit[terms.grid] += b;
        credit[terms.site] += d;
    }

    function withdraw() external once {
        uint256 amount = credit[msg.sender];
        require(amount > 0, "nothing due");
        credit[msg.sender] = 0;
        _send(msg.sender, amount);
    }
}
