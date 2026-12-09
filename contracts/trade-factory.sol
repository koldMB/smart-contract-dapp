// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "./trade.sol";

/// @title TradeFactory - creates and indexes independent escrow listings
contract TradeFactory {
    address[] private trades;

    event TradeCreated(
        address indexed tradeAddress,
        address indexed seller,
        string item,
        uint256 price
    );

    function createTrade(string calldata _item, uint256 _price)
        external
        returns (address tradeAddress)
    {
        Trade trade = new Trade(_item, _price);
        trade.initializeSeller(msg.sender);
        tradeAddress = address(trade);
        trades.push(tradeAddress);
        emit TradeCreated(tradeAddress, msg.sender, _item, _price);
    }

    function getTrades() external view returns (address[] memory) {
        return trades;
    }
}
