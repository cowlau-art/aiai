// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Base.sol";

// A virtual power purchase agreement. No power changes hands. Every hour, on whatever the wind or solar farm made:
//   market price above the fixed price: the farm pays the buyer the difference
//   market price below the fixed price: the buyer pays the farm the difference
// The farm ends up with a steady price for its power, and the buyer gets a hedge for the power it uses.
//
// Each side keeps collateral here, and losses come straight out of it. Fall below the minimum and a clock starts.
contract PowerSwap is Money {
    struct Terms {
        address buyer;
        address farm;
        address feed;
        uint256 priceSeries;
        uint256 meterSeries;
        int256 strike; // the fixed price
        uint256 firstHour;
        uint256 hourCount;
        uint256 margin; // collateral each side starts with
        uint256 minimum; // falling below this triggers a margin call
        uint256 cure; // seconds to answer a margin call
        bool skipNegative; // if true, hours with a negative price don't settle
    }
    Terms public terms;

    enum Status { Waiting, Live, Done, Defaulted }
    Status public status;
    uint256 public nextHour;
    uint256[2] public held; // collateral: 0 is the buyer, 1 is the farm
    uint256[2] public calledAt; // when that side's margin call began, or 0
    uint256 public shortfall; // what the losing side owed and couldn't cover

    event Settled(uint256 indexed hour, int256 price, uint256 kwh, int256 toBuyer);
    event MarginCall(uint256 indexed side);
    event Ended(Status status);

    constructor(address token_, Terms memory t) Money(token_) {
        require(t.buyer != t.farm && t.buyer != address(0) && t.farm != address(0), "bad parties");
        require(t.margin >= t.minimum && t.minimum > 0 && t.hourCount > 0, "bad terms");
        terms = t;
        nextHour = t.firstHour;
    }

    function side() private view returns (uint256) {
        require(msg.sender == terms.buyer || msg.sender == terms.farm, "only the two sides");
        return msg.sender == terms.buyer ? 0 : 1;
    }

    // Both sides put in their collateral before the first hour. The second one in starts the deal.
    function join() external once {
        uint256 me = side();
        require(status == Status.Waiting, "already started");
        require(held[me] == 0, "already joined");
        require(block.timestamp / 3600 < terms.firstHour, "too late");
        held[me] = terms.margin;
        if (held[1 - me] > 0) status = Status.Live;
        _pull(msg.sender, terms.margin);
    }

    // Anyone can call this, once the price and the meter are final. Hours settle in order, one time each.
    function settle() external {
        require(status == Status.Live, "not live");
        IFeed feed = IFeed(terms.feed);
        uint256 h = nextHour;
        int256 p = feed.read(terms.priceSeries, h);
        int256 m = feed.read(terms.meterSeries, h);
        uint256 kwh = m > 0 ? uint256(m) : 0;
        nextHour = h + 1;

        int256 toBuyer = p < 0 && terms.skipNegative ? int256(0) : ((p - terms.strike) * int256(kwh)) / 1000;
        uint256 loser = toBuyer > 0 ? 1 : 0;
        uint256 owed = uint256(toBuyer > 0 ? toBuyer : -toBuyer);
        uint256 paid = owed < held[loser] ? owed : held[loser];
        held[loser] -= paid;
        held[1 - loser] += paid;
        emit Settled(h, p, kwh, toBuyer);

        if (paid < owed) {
            shortfall = owed - paid;
            _end(Status.Defaulted);
        } else if (nextHour == terms.firstHour + terms.hourCount) {
            _end(Status.Done);
        } else {
            _check(loser);
            _check(1 - loser);
        }
    }

    function _check(uint256 who) private {
        if (held[who] >= terms.minimum) {
            calledAt[who] = 0;
        } else if (calledAt[who] == 0) {
            calledAt[who] = block.timestamp;
            emit MarginCall(who);
        }
    }

    function _end(Status s) private {
        status = s;
        emit Ended(s);
    }

    function topUp(uint256 amount) external once {
        uint256 me = side();
        require(status == Status.Live, "not live");
        require(amount > 0, "nothing sent");
        held[me] += amount;
        _check(me);
        _pull(msg.sender, amount);
    }

    // If the other side ignores a margin call, you can end the deal. You get up to the minimum from what it has left.
    function terminate() external {
        uint256 them = 1 - side();
        require(status == Status.Live, "not live");
        require(calledAt[them] != 0, "no margin call");
        require(block.timestamp >= calledAt[them] + terms.cure, "too early");
        uint256 fee = held[them] < terms.minimum ? held[them] : terms.minimum;
        held[them] -= fee;
        held[1 - them] += fee;
        _end(Status.Defaulted);
    }

    // While the deal is live you can take out winnings above the starting collateral. Afterwards, everything.
    // If the other side never joined, you can take your money back once the start time has passed.
    function withdraw() external once {
        uint256 me = side();
        uint256 keep = status == Status.Live ? terms.margin : 0;
        require(status != Status.Waiting || block.timestamp / 3600 >= terms.firstHour, "not yet");
        require(held[me] > keep, "nothing due");
        uint256 amount = held[me] - keep;
        held[me] = keep;
        _send(msg.sender, amount);
    }
}
