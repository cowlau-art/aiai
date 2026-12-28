// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// A contract can't see a power price or read a meter. Three reporters tell it, and it uses the middle answer.
// One reporter can lie, break or go quiet without changing the result. Two working together can change it.
//
// A reading is final once two reporters match, or once all three are in. After that nothing can move it:
// if two of three numbers are equal, the middle one is that number whatever the third says.
contract Feed {
    address[3] public reporters;

    struct Reading {
        int256[3] value;
        bool[3] sent;
    }
    mapping(uint256 => mapping(uint256 => Reading)) private readings;

    event Reported(uint256 indexed series, uint256 indexed hour, uint256 reporter, int256 value);

    constructor(address[3] memory reporters_) {
        require(reporters_[0] != reporters_[1] && reporters_[1] != reporters_[2] && reporters_[0] != reporters_[2], "same reporter twice");
        reporters = reporters_;
    }

    function report(uint256 series, uint256 hour, int256 value) external {
        uint256 i = msg.sender == reporters[0] ? 0 : msg.sender == reporters[1] ? 1 : 2;
        require(msg.sender == reporters[i], "only reporters");
        require(block.timestamp / 3600 > hour, "hour not over");
        Reading storage r = readings[series][hour];
        require(!r.sent[i], "already reported");
        r.sent[i] = true;
        r.value[i] = value;
        emit Reported(series, hour, i, value);
    }

    function read(uint256 series, uint256 hour) external view returns (int256) {
        Reading storage r = readings[series][hour];
        (int256 a, int256 b, int256 c) = (r.value[0], r.value[1], r.value[2]);
        if (r.sent[0] && r.sent[1] && a == b) return a;
        if (r.sent[1] && r.sent[2] && b == c) return b;
        if (r.sent[0] && r.sent[2] && a == c) return c;
        require(r.sent[0] && r.sent[1] && r.sent[2], "not final");
        if (a > b) (a, b) = (b, a); // now a <= b, and the middle is c held between them
        return c < a ? a : c > b ? b : c;
    }
}
