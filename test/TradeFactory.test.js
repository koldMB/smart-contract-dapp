const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("TradeFactory", function () {
  const PRICE = ethers.parseEther("1");

  async function deployFixture() {
    const [seller, anotherSeller] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("TradeFactory");
    const factory = await Factory.deploy();
    await factory.waitForDeployment();
    return { factory, seller, anotherSeller };
  }

  it("creates a listing with the caller as seller and indexes it", async function () {
    const { factory, seller } = await deployFixture();
    const tx = await factory.connect(seller).createTrade("Book", PRICE);
    const receipt = await tx.wait();
    const factoryAddress = (await factory.getAddress()).toLowerCase();
    const event = receipt.logs
      .filter((log) => log.address.toLowerCase() === factoryAddress)
      .map((log) => factory.interface.parseLog(log))
      .find((parsed) => parsed && parsed.name === "TradeCreated");

    expect(event.args.seller).to.equal(seller.address);
    expect(await factory.getTrades()).to.deep.equal([event.args.tradeAddress]);

    const trade = await ethers.getContractAt("Trade", event.args.tradeAddress);
    expect(await trade.seller()).to.equal(seller.address);
    expect(await trade.item()).to.equal("Book");
    expect(await trade.price()).to.equal(PRICE);
  });

  it("keeps listings independent for different sellers", async function () {
    const { factory, seller, anotherSeller } = await deployFixture();
    await factory.connect(seller).createTrade("Book", PRICE);
    await factory.connect(anotherSeller).createTrade("Lamp", PRICE * 2n);

    const [bookAddress, lampAddress] = await factory.getTrades();
    const book = await ethers.getContractAt("Trade", bookAddress);
    const lamp = await ethers.getContractAt("Trade", lampAddress);

    expect(bookAddress).not.to.equal(lampAddress);
    expect(await book.seller()).to.equal(seller.address);
    expect(await lamp.seller()).to.equal(anotherSeller.address);
    expect(await book.state()).to.equal(0);
    expect(await lamp.state()).to.equal(0);
  });

  it("rejects invalid listing data without indexing a Trade", async function () {
    const { factory } = await deployFixture();
    await expect(factory.createTrade("", PRICE)).to.be.revertedWith("Trade: empty item");
    await expect(factory.createTrade("Book", 0)).to.be.revertedWith("Trade: price must be > 0");
    expect(await factory.getTrades()).to.deep.equal([]);
  });
});
