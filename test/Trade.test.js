const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("Trade", function () {
  const PRICE = ethers.parseEther("1");

  async function deployFixture() {
    const [seller, buyer, courier, stranger] = await ethers.getSigners();
    const Trade = await ethers.getContractFactory("Trade");
    const trade = await Trade.deploy("Book", PRICE);
    await trade.waitForDeployment();
    return { trade, seller, buyer, courier, stranger };
  }

  it("happy path: order -> confirm -> deliver -> receipt pays seller", async function () {
    const { trade, seller, buyer, courier } = await deployFixture();

    await trade.connect(buyer).order({ value: PRICE });
    expect(await trade.state()).to.equal(1); // Ordered

    await trade.connect(seller).confirmOrder(courier.address);
    expect(await trade.state()).to.equal(2); // Confirmed

    await trade.connect(courier).markDelivered();
    expect(await trade.state()).to.equal(3); // Delivered

    await expect(
      trade.connect(buyer).confirmReceipt()
    ).to.changeEtherBalances([seller, trade], [PRICE, -PRICE]);

    expect(await trade.state()).to.equal(4); // Completed
  });

  it("rejects wrong payment amount", async function () {
    const { trade, buyer } = await deployFixture();
    await expect(
      trade.connect(buyer).order({ value: PRICE - 1n })
    ).to.be.revertedWith("Trade: wrong payment amount");
  });

  it("rejects non-buyer trying to confirm receipt", async function () {
    const { trade, seller, buyer, courier, stranger } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });
    await trade.connect(seller).confirmOrder(courier.address);
    await trade.connect(courier).markDelivered();

    await expect(
      trade.connect(stranger).confirmReceipt()
    ).to.be.revertedWith("Trade: caller is not buyer");
  });

  it("rejects seller confirming before buyer orders", async function () {
    const { trade, seller, courier } = await deployFixture();
    await expect(
      trade.connect(seller).confirmOrder(courier.address)
    ).to.be.revertedWith("Trade: invalid state for this action");
  });

  it("buyer can cancel before seller confirms and gets a refund", async function () {
    const { trade, buyer } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });

    await expect(
      trade.connect(buyer).cancelBeforeConfirm()
    ).to.changeEtherBalances([buyer, trade], [PRICE, -PRICE]);

    expect(await trade.state()).to.equal(5); // Cancelled
  });

  it("cannot cancel after seller confirmed", async function () {
    const { trade, seller, buyer, courier } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });
    await trade.connect(seller).confirmOrder(courier.address);

    await expect(
      trade.connect(buyer).cancelBeforeConfirm()
    ).to.be.revertedWith("Trade: invalid state for this action");
  });

  it("cannot pay seller twice", async function () {
    const { trade, seller, buyer, courier } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });
    await trade.connect(seller).confirmOrder(courier.address);
    await trade.connect(courier).markDelivered();
    await trade.connect(buyer).confirmReceipt();

    await expect(
      trade.connect(buyer).confirmReceipt()
    ).to.be.revertedWith("Trade: invalid state for this action");
  });

  it("seller cannot order their own item", async function () {
    const { trade, seller } = await deployFixture();
    await expect(
      trade.connect(seller).order({ value: PRICE })
    ).to.be.revertedWith("Trade: seller cannot buy own item");
  });

  it("rejects courier == seller and courier == buyer", async function () {
    const { trade, seller, buyer } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });
    await expect(
      trade.connect(seller).confirmOrder(seller.address)
    ).to.be.revertedWith("Trade: courier must be a third party");
    await expect(
      trade.connect(seller).confirmOrder(buyer.address)
    ).to.be.revertedWith("Trade: courier must be a third party");
  });

  it("stranger cannot mark delivered or cancel", async function () {
    const { trade, seller, buyer, courier, stranger } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });
    await trade.connect(seller).confirmOrder(courier.address);

    await expect(
      trade.connect(stranger).markDelivered()
    ).to.be.revertedWith("Trade: caller is not courier");

    await expect(
      trade.connect(stranger).cancelBeforeConfirm()
    ).to.be.revertedWith("Trade: caller is not buyer");
  });

  it("cannot order after completed or cancelled", async function () {
    const { trade, seller, buyer, courier } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });
    await trade.connect(seller).confirmOrder(courier.address);
    await trade.connect(courier).markDelivered();
    await trade.connect(buyer).confirmReceipt();

    await expect(
      trade.connect(buyer).order({ value: PRICE })
    ).to.be.revertedWith("Trade: invalid state for this action");
  });

  it("cannot order twice", async function () {
    const { trade, buyer } = await deployFixture();
    await trade.connect(buyer).order({ value: PRICE });
    await expect(
      trade.connect(buyer).order({ value: PRICE })
    ).to.be.revertedWith("Trade: invalid state for this action");
  });

  it("rejects zero payment", async function () {
    const { trade, buyer } = await deployFixture();
    await expect(
      trade.connect(buyer).order({ value: 0 })
    ).to.be.revertedWith("Trade: wrong payment amount");
  });

  describe("updateListing", function () {
    it("seller can change item and price before anyone orders", async function () {
      const { trade, seller } = await deployFixture();
      const newPrice = ethers.parseEther("2.5");
      await expect(trade.connect(seller).updateListing("Lamp", newPrice))
        .to.emit(trade, "ListingUpdated").withArgs("Lamp", newPrice);
      expect(await trade.item()).to.equal("Lamp");
      expect(await trade.price()).to.equal(newPrice);
    });

    it("buyer must pay the new price after an update", async function () {
      const { trade, seller, buyer } = await deployFixture();
      const newPrice = ethers.parseEther("0.5");
      await trade.connect(seller).updateListing("Book", newPrice);
      await expect(
        trade.connect(buyer).order({ value: PRICE })
      ).to.be.revertedWith("Trade: wrong payment amount");
      await expect(
        trade.connect(buyer).order({ value: newPrice })
      ).to.changeEtherBalances([buyer, trade], [-newPrice, newPrice]);
    });

    it("non-seller cannot update", async function () {
      const { trade, stranger } = await deployFixture();
      await expect(
        trade.connect(stranger).updateListing("Lamp", PRICE)
      ).to.be.revertedWith("Trade: caller is not seller");
    });

    it("cannot update after the buyer has paid", async function () {
      const { trade, seller, buyer } = await deployFixture();
      await trade.connect(buyer).order({ value: PRICE });
      await expect(
        trade.connect(seller).updateListing("Lamp", PRICE)
      ).to.be.revertedWith("Trade: invalid state for this action");
    });

    it("rejects empty item and zero price", async function () {
      const { trade, seller } = await deployFixture();
      await expect(
        trade.connect(seller).updateListing("", PRICE)
      ).to.be.revertedWith("Trade: empty item");
      await expect(
        trade.connect(seller).updateListing("Lamp", 0)
      ).to.be.revertedWith("Trade: price must be > 0");
    });
  });

  describe("cancelAfterTimeout", function () {
    it("reverts before the confirmation deadline", async function () {
      const { trade, buyer } = await deployFixture();
      await trade.connect(buyer).order({ value: PRICE });
      await time.increase(4 * 60);

      await expect(
        trade.connect(buyer).cancelAfterTimeout()
      ).to.be.revertedWith("Trade: confirmation timeout not reached");
    });

    it("refunds the buyer and cancels after the deadline", async function () {
      const { trade, buyer } = await deployFixture();
      await trade.connect(buyer).order({ value: PRICE });
      await time.increase(5 * 60);

      await expect(
        trade.connect(buyer).cancelAfterTimeout()
      ).to.changeEtherBalances([buyer, trade], [PRICE, -PRICE]);

      const [cancelled] = await trade.queryFilter(trade.filters.Cancelled());
      expect(cancelled.args.buyer).to.equal(buyer.address);
      expect(cancelled.args.refund).to.equal(PRICE);
      expect(await trade.state()).to.equal(5); // Cancelled
    });

    it("allows the seller to confirm before the deadline", async function () {
      const { trade, seller, buyer, courier } = await deployFixture();
      await trade.connect(buyer).order({ value: PRICE });
      await time.increase(4 * 60);

      await trade.connect(seller).confirmOrder(courier.address);

      expect(await trade.state()).to.equal(2); // Confirmed
      await expect(
        trade.connect(buyer).cancelAfterTimeout()
      ).to.be.revertedWith("Trade: invalid state for this action");
    });

    it("reverts after the order is completed", async function () {
      const { trade, seller, buyer, courier } = await deployFixture();
      await trade.connect(buyer).order({ value: PRICE });
      await trade.connect(seller).confirmOrder(courier.address);
      await trade.connect(courier).markDelivered();
      await trade.connect(buyer).confirmReceipt();

      await expect(
        trade.connect(buyer).cancelAfterTimeout()
      ).to.be.revertedWith("Trade: invalid state for this action");
    });
  });
});