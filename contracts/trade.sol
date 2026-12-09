// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Trade - goods purchase and delivery escrow
/// @notice Seller publishes item+price, buyer pays into escrow, seller assigns
///         courier, courier marks delivered, buyer confirms receipt, seller is paid.
///         Buyer can cancel (and get refund) any time before seller confirms.
contract Trade {
    enum State {
        Created,    // item published, waiting for buyer
        Ordered,    // buyer paid, waiting for seller to confirm
        Confirmed,  // seller confirmed + courier assigned
        Delivered,  // courier marked delivered
        Completed,  // buyer confirmed receipt, seller paid
        Cancelled   // buyer cancelled before seller confirmed, buyer refunded
    }

    address public immutable seller;
    address public buyer;
    address public courier;

    string public item;
    uint256 public price;
    State public state;

    event ItemPublished(string item, uint256 price);
    event ListingUpdated(string item, uint256 price);
    event OrderPlaced(address indexed buyer, uint256 amount);
    event OrderConfirmed(address indexed courier);
    event Delivered();
    event ReceiptConfirmed(address indexed seller, uint256 amount);
    event Cancelled(address indexed buyer, uint256 refund);

    modifier onlySeller() {
        require(msg.sender == seller, "Trade: caller is not seller");
        _;
    }

    modifier onlyBuyer() {
        require(msg.sender == buyer, "Trade: caller is not buyer");
        _;
    }

    modifier onlyCourier() {
        require(msg.sender == courier, "Trade: caller is not courier");
        _;
    }

    modifier inState(State expected) {
        require(state == expected, "Trade: invalid state for this action");
        _;
    }

    constructor(string memory _item, uint256 _price) {
        require(bytes(_item).length > 0, "Trade: empty item");
        require(_price > 0, "Trade: price must be > 0");
        seller = msg.sender;
        item = _item;
        price = _price;
        state = State.Created;
        emit ItemPublished(_item, _price);
    }

    /// @notice Seller changes the item and/or price. Only allowed while the
    ///         listing is still open (before anyone has paid), so a buyer's
    ///         escrowed payment can never be affected.
    function updateListing(string calldata _item, uint256 _price)
        external
        onlySeller
        inState(State.Created)
    {
        require(bytes(_item).length > 0, "Trade: empty item");
        require(_price > 0, "Trade: price must be > 0");
        item = _item;
        price = _price;
        emit ListingUpdated(_item, _price);
    }

    /// @notice Buyer orders the item and pays exactly `price` into escrow.
    function order() external payable inState(State.Created) {
        require(msg.sender != seller, "Trade: seller cannot buy own item");
        require(msg.value == price, "Trade: wrong payment amount");
        buyer = msg.sender;
        state = State.Ordered;
        emit OrderPlaced(msg.sender, msg.value);
    }

    /// @notice Seller confirms the order and assigns the courier.
    function confirmOrder(address _courier)
        external
        onlySeller
        inState(State.Ordered)
    {
        require(_courier != address(0), "Trade: zero courier");
        require(
            _courier != seller && _courier != buyer,
            "Trade: courier must be a third party"
        );
        courier = _courier;
        state = State.Confirmed;
        emit OrderConfirmed(_courier);
    }

    /// @notice Courier marks the item as delivered.
    function markDelivered() external onlyCourier inState(State.Confirmed) {
        state = State.Delivered;
        emit Delivered();
    }

    /// @notice Buyer confirms receipt; seller receives the escrowed payment.
    function confirmReceipt() external onlyBuyer inState(State.Delivered) {
        state = State.Completed;
        uint256 amount = address(this).balance;
        (bool ok, ) = seller.call{value: amount}("");
        require(ok, "Trade: payout failed");
        emit ReceiptConfirmed(seller, amount);
    }

    /// @notice Buyer can cancel and get a refund before seller confirms.
    function cancelBeforeConfirm() external onlyBuyer inState(State.Ordered) {
        state = State.Cancelled;
        uint256 amount = address(this).balance;
        (bool ok, ) = buyer.call{value: amount}("");
        require(ok, "Trade: refund failed");
        emit Cancelled(buyer, amount);
    }
}