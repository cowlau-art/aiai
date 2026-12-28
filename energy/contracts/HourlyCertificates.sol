// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Base.sol";

// Proof of clean power, stamped with the hour it was made.
//
// Most clean energy claims match a whole year at once, so summer solar can cover a winter night. Here a certificate
// only counts against power used in the same hour, only once, and never for more than the meter says was used.
contract HourlyCertificates {
    IFeed public immutable feed;

    struct Plant {
        address owner;
        uint256 meter;
    }
    Plant[] public plants;
    mapping(uint256 => bool) public meterTaken;
    mapping(uint256 => mapping(uint256 => bool)) public issued; // plant, hour
    mapping(uint256 => mapping(address => uint256)) public balance; // hour, holder: kWh
    mapping(address => uint256) public loadMeter;
    mapping(address => mapping(uint256 => uint256)) public matched; // user, hour: kWh

    address public immutable registrar; // checks that a plant is real and clean, which code can't do

    event Issued(uint256 indexed plant, uint256 indexed hour, uint256 kwh);
    event Moved(uint256 indexed hour, address indexed from, address indexed to, uint256 kwh);
    event Used(uint256 indexed hour, address indexed user, uint256 kwh);

    constructor(address feed_, address registrar_) {
        feed = IFeed(feed_);
        registrar = registrar_;
    }

    function addPlant(address owner, uint256 meter) external {
        require(msg.sender == registrar, "only registrar");
        require(!meterTaken[meter], "meter taken");
        meterTaken[meter] = true;
        plants.push(Plant(owner, meter));
    }

    function addUser(address user, uint256 meter) external {
        require(msg.sender == registrar, "only registrar");
        require(!meterTaken[meter], "meter taken");
        require(loadMeter[user] == 0 && meter != 0, "already added");
        meterTaken[meter] = true;
        loadMeter[user] = meter;
    }

    // Anyone can call this. The certificates go to the plant's owner, once for each hour.
    function issue(uint256 plant, uint256 hour) external {
        require(plant < plants.length, "no such plant");
        require(!issued[plant][hour], "already issued");
        int256 made = feed.read(plants[plant].meter, hour);
        require(made > 0, "nothing made");
        issued[plant][hour] = true;
        balance[hour][plants[plant].owner] += uint256(made);
        emit Issued(plant, hour, uint256(made));
    }

    function send(address to, uint256 hour, uint256 kwh) external {
        require(balance[hour][msg.sender] >= kwh, "not enough");
        balance[hour][msg.sender] -= kwh;
        balance[hour][to] += kwh;
        emit Moved(hour, msg.sender, to, kwh);
    }

    // Uses up certificates against your own power use in the hour they were made.
    function use(uint256 hour, uint256 kwh) external {
        require(loadMeter[msg.sender] != 0, "no meter");
        require(balance[hour][msg.sender] >= kwh, "not enough");
        int256 load = feed.read(loadMeter[msg.sender], hour);
        require(load > 0 && matched[msg.sender][hour] + kwh <= uint256(load), "more than you used");
        balance[hour][msg.sender] -= kwh;
        matched[msg.sender][hour] += kwh;
        emit Used(hour, msg.sender, kwh);
    }

    // Share of your power that was matched hour by hour, in hundredths of a percent.
    function score(address user, uint256 from, uint256 hourCount) external view returns (uint256) {
        uint256 used;
        uint256 clean;
        for (uint256 h = from; h < from + hourCount; h++) {
            int256 load = feed.read(loadMeter[user], h);
            if (load > 0) used += uint256(load);
            clean += matched[user][h];
        }
        return used == 0 ? 0 : (clean * 10000) / used;
    }
}
