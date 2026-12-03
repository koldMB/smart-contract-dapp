const hre = require("hardhat");

async function main() {
  const [seller] = await hre.ethers.getSigners();

  const Trade = await hre.ethers.getContractFactory("Trade");
  const trade = await Trade.deploy("Book", hre.ethers.parseEther("1"));
  await trade.waitForDeployment();

  console.log("Trade deployed to:", await trade.getAddress());
  console.log("Seller:", seller.address);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});