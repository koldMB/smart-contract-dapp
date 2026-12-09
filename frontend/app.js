/* global ethers, APP_CONFIG */

const ABI = [
  "function item() view returns (string)",
  "function price() view returns (uint256)",
  "function seller() view returns (address)",
  "function buyer() view returns (address)",
  "function courier() view returns (address)",
  "function state() view returns (uint8)",
  "function order() payable",
  "function confirmOrder(address _courier)",
  "function markDelivered()",
  "function confirmReceipt()",
  "function cancelBeforeConfirm()"
];

const STATE_NAMES = ["Created", "Ordered", "Confirmed", "Delivered", "Completed", "Cancelled"];
const TARGET_CHAIN_ID = APP_CONFIG.chainId;

const $ = (id) => document.getElementById(id);

let provider, signer, contract, account, chainId;

function setStatus(msg) {
  $("status").textContent = msg;
}

function setTxHash(hash) {
  $("txHash").textContent = hash ? `tx: ${hash}` : "";
}

function show(id, visible) {
  $(id).classList.toggle("hidden", !visible);
}

function shortAddr(a) {
  if (!a || a === ethers.ZeroAddress) return "—";
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

async function connect() {
  if (!window.ethereum) {
    alert("MetaMask is not installed. Install it from https://metamask.io/");
    return;
  }
  try {
    provider = new ethers.BrowserProvider(window.ethereum);
    await provider.send("eth_requestAccounts", []);
    signer = await provider.getSigner();
    account = await signer.getAddress();

    const net = await provider.getNetwork();
    chainId = Number(net.chainId);

    contract = new ethers.Contract(APP_CONFIG.contractAddress, ABI, signer);

    await refresh();
  } catch (err) {
    setStatus(`Connection failed: ${err.message}`);
  }
}

async function refresh() {
  $("account").textContent = account || "not connected";
  $("network").textContent = chainId === undefined ? "—" : `${chainId}`;

  const onTargetChain = chainId === TARGET_CHAIN_ID;
  show("networkWarning", !onTargetChain && account !== undefined);

  if (!contract || !onTargetChain) {
    ["actionOrder", "actionConfirm", "actionDeliver", "actionReceipt", "actionCancel"].forEach((id) => show(id, false));
    $("noActions").classList.remove("hidden");
    $("noActions").textContent = onTargetChain
      ? "Connect MetaMask to see the actions available to your account."
      : "Switch MetaMask to the Hardhat Local network (chain ID 31337).";
    return;
  }

  const [item, price, seller, buyer, courier, stateRaw] = await Promise.all([
    contract.item(),
    contract.price(),
    contract.seller(),
    contract.buyer(),
    contract.courier(),
    contract.state()
  ]);
  const state = Number(stateRaw);

  $("sItem").textContent = item;
  $("sPrice").textContent = `${ethers.formatEther(price)} ETH`;
  $("sSeller").textContent = shortAddr(seller);
  $("sBuyer").textContent = shortAddr(buyer);
  $("sCourier").textContent = shortAddr(courier);

  const badge = $("sState");
  badge.textContent = STATE_NAMES[state];
  badge.className = "badge " + (state === 4 ? "done" : state === 5 ? "fail" : "active");

  document.querySelectorAll(".priceOut").forEach((el) => {
    el.textContent = `${ethers.formatEther(price)} ETH`;
  });

  const me = (account || "").toLowerCase();
  const isSeller = me && seller.toLowerCase() === me;
  const isBuyer = me && buyer.toLowerCase() === me;
  const isCourier = me && courier.toLowerCase() === me;

  const roleParts = [];
  if (isSeller) roleParts.push("Seller");
  if (isBuyer) roleParts.push("Buyer");
  if (isCourier) roleParts.push("Courier");
  $("roleHint").textContent = roleParts.length ? `You are: ${roleParts.join(", ")}` : "You are not a participant in this trade.";

  // Show only actions the current account can actually perform in the current state.
  show("actionOrder", state === 0 && !isSeller);
  show("actionConfirm", state === 1 && isSeller);
  show("actionDeliver", state === 2 && isCourier);
  show("actionReceipt", state === 3 && isBuyer);
  show("actionCancel", state === 1 && isBuyer);

  const anyVisible = ["actionOrder", "actionConfirm", "actionDeliver", "actionReceipt", "actionCancel"]
    .some((id) => !$(id).classList.contains("hidden"));
  $("noActions").classList.toggle("hidden", anyVisible);
  $("noActions").textContent = "No actions available for your account in the current state.";
}

async function runTx(label, fn) {
  setTxHash("");
  setStatus(`${label}: waiting for wallet confirmation…`);
  try {
    const tx = await fn();
    setTxHash(tx.hash);
    setStatus(`${label}: sent. Waiting for confirmation…`);
    await tx.wait();
    setStatus(`${label}: confirmed.`);
    await refresh();
  } catch (err) {
    if (err.code === "ACTION_REJECTED" || /rejected/i.test(err.message || "")) {
      setStatus(`${label}: rejected in wallet.`);
    } else if (err.reason) {
      setStatus(`${label}: reverted — ${err.reason}`);
    } else if (err.shortMessage) {
      setStatus(`${label}: ${err.shortMessage}`);
    } else {
      setStatus(`${label}: error — ${err.message}`);
    }
  }
}

// Button handlers
$("connectBtn").addEventListener("click", connect);
$("refreshBtn").addEventListener("click", () => refresh().catch((e) => setStatus(`Refresh failed: ${e.message}`)));
$("orderBtn").addEventListener("click", () => {
  const price = BigInt(contract.runner ? 0 : 0); // placeholder for clarity
  runTx("Order", async () => {
    const p = await contract.price();
    return contract.order({ value: p });
  });
});
$("confirmBtn").addEventListener("click", () => {
  const c = $("courierInput").value.trim();
  if (!ethers.isAddress(c)) {
    setStatus("Confirm: invalid courier address.");
    return;
  }
  runTx("Confirm order", () => contract.confirmOrder(c));
});
$("deliverBtn").addEventListener("click", () => runTx("Mark delivered", () => contract.markDelivered()));
$("receiptBtn").addEventListener("click", () => runTx("Confirm receipt", () => contract.confirmReceipt()));
$("cancelBtn").addEventListener("click", () => runTx("Cancel order", () => contract.cancelBeforeConfirm()));

// React to account / network changes from MetaMask
if (window.ethereum) {
  window.ethereum.on("accountsChanged", async () => {
    setStatus("Account changed. Reconnecting…");
    await connect();
  });
  window.ethereum.on("chainChanged", () => {
    // Simplest safe behaviour: reload the page so signer/browser state is fresh.
    window.location.reload();
  });
}

setStatus("Not connected. Click Connect MetaMask.");