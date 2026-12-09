const hre = require("hardhat");

const PRICE = hre.ethers.parseEther("1");
const CONFIRM_TIMEOUT = 5 * 60;

async function deployTrade(seller, item) {
  const Trade = await hre.ethers.getContractFactory("Trade");
  const trade = await Trade.connect(seller).deploy(item, PRICE);
  await trade.waitForDeployment();
  return trade;
}

async function logGas(label, transactionPromise) {
  const transaction = await transactionPromise;
  await transaction.wait();
  const receipt = await hre.network.provider.send("eth_getTransactionReceipt", [transaction.hash]);
  if (!receipt || !receipt.effectiveGasPrice) {
    throw new Error(`Missing transaction receipt data for ${label}.`);
  }

  const gasUsed = BigInt(receipt.gasUsed);
  const effectiveGasPrice = BigInt(receipt.effectiveGasPrice);
  console.log(
    `${label}: Gas used: ${gasUsed} | Effective gas price: ${hre.ethers.formatUnits(effectiveGasPrice, "gwei")} gwei`
  );
}

async function main() {
  const network = await hre.ethers.provider.getNetwork();
  if (network.chainId !== 31337n) {
    throw new Error(`Expected Hardhat Local chain 31337, got ${network.chainId}.`);
  }

  const [seller, buyer, courier] = await hre.ethers.getSigners();
  const trade = await deployTrade(seller, "Gas report delivery");

  await logGas("order()", trade.connect(buyer).order({ value: PRICE }));
  await logGas("confirmOrder()", trade.connect(seller).confirmOrder(courier.address));
  await logGas("markDelivered()", trade.connect(courier).markDelivered());
  await logGas("confirmReceipt()", trade.connect(buyer).confirmReceipt());

  const beforeConfirmCancel = await deployTrade(seller, "Gas report early cancellation");
  await beforeConfirmCancel.connect(buyer).order({ value: PRICE });
  await logGas("cancelBeforeConfirm()", beforeConfirmCancel.connect(buyer).cancelBeforeConfirm());

  const afterTimeoutCancel = await deployTrade(seller, "Gas report timeout cancellation");
  await afterTimeoutCancel.connect(buyer).order({ value: PRICE });
  await hre.network.provider.send("evm_increaseTime", [CONFIRM_TIMEOUT + 1]);
  await hre.network.provider.send("evm_mine");
  await logGas("cancelAfterTimeout()", afterTimeoutCancel.connect(buyer).cancelAfterTimeout());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
