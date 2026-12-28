// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Base.sol";

// Lets these contracts settle on PowerIndex, a Nordic power price published on a test blockchain through Chainlink by
// Hilding Wollbo: github.com/wollbo/powerindex. This is separate code that reads his contract.
//
// PowerIndex gives one average price a day for each price area, in euros. So every hour of a delivery day gets that
// day's price. A Nordic delivery day runs from midnight to midnight in Central European time.
//
// It last published for March 28, 2026, and it missed some days before that. Test with it. Don't depend on it.
interface IPowerIndex {
    function commitments(bytes32 index, bytes32 area, uint32 date)
        external
        view
        returns (bytes32 datasetHash, int256 value1e6, address reporter, uint64 reportedAt);
}

contract PowerIndexFeed is IFeed {
    bytes32 public constant INDEX = keccak256("NORDPOOL_DAYAHEAD_VWAP_V1");
    IPowerIndex public immutable source;
    IFeed public immutable other; // anything that isn't a price area, such as a meter, comes from here
    mapping(uint256 => bool) public isArea;

    constructor(address source_, string[] memory areas, address other_) {
        source = IPowerIndex(source_);
        other = IFeed(other_);
        for (uint256 i = 0; i < areas.length; i++) isArea[areaSeries(areas[i])] = true;
    }

    // The series number for a price area, such as "SE3" for Stockholm.
    function areaSeries(string memory area) public pure returns (uint256) {
        return uint256(keccak256(bytes(area)));
    }

    function read(uint256 series, uint256 hour) external view returns (int256) {
        if (!isArea[series]) return other.read(series, hour);
        (, int256 value, , uint64 reportedAt) = source.commitments(INDEX, bytes32(series), deliveryDate(hour));
        require(reportedAt != 0, "not final");
        return value;
    }

    // The delivery day an hour belongs to, as a number like 20260328.
    function deliveryDate(uint256 hour) public pure returns (uint32) {
        (uint256 y, , ) = _date(hour / 24);
        // Summer time runs from 1 am UTC on the last Sunday of March to 1 am UTC on the last Sunday of October.
        bool summer = hour >= _lastSunday(y, 3) * 24 + 1 && hour < _lastSunday(y, 10) * 24 + 1;
        (uint256 year, uint256 month, uint256 day) = _date((hour + (summer ? 2 : 1)) / 24);
        return uint32(year * 10000 + month * 100 + day);
    }

    // Days since 1970 for the last Sunday of a month that has 31 days.
    function _lastSunday(uint256 y, uint256 m) private pure returns (uint256) {
        uint256 last = _days(y, m, 31);
        return last - ((last + 4) % 7); // January 1, 1970 was a Thursday
    }

    // Calendar arithmetic that counts years from March, so a leap day always comes last.
    function _days(uint256 y, uint256 m, uint256 d) private pure returns (uint256) {
        if (m <= 2) y--;
        uint256 inYear = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1;
        return y * 365 + y / 4 - y / 100 + y / 400 + inYear - 719468;
    }

    function _date(uint256 z) private pure returns (uint256 y, uint256 m, uint256 d) {
        z += 719468;
        uint256 era = z / 146097;
        uint256 inEra = z - era * 146097;
        uint256 yearOfEra = (inEra - inEra / 1460 + inEra / 36524 - inEra / 146096) / 365;
        uint256 inYear = inEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100);
        uint256 mp = (5 * inYear + 2) / 153;
        d = inYear - (153 * mp + 2) / 5 + 1;
        m = mp < 10 ? mp + 3 : mp - 9;
        y = yearOfEra + era * 400 + (m <= 2 ? 1 : 0);
    }
}
