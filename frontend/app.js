/* global ethers, APP_CONFIG */

const ABI = [
  "function item() view returns (string)",
  "function price() view returns (uint256)",
  "function seller() view returns (address)",
  "function buyer() view returns (address)",
  "function courier() view returns (address)",
  "function state() view returns (uint8)",
  "function order() payable",
  "function updateListing(string _item, uint256 _price)",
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

function updateProgress(state) {
  const track = $("track");
  const knownState = Number.isInteger(state) && state >= 0 && state < STATE_NAMES.length;
  const cancelled = knownState && state === 5;
  const status = STATE_NAMES[state] || "Unknown";

  track.classList.toggle("cancelled", cancelled);
  track.setAttribute(
    "aria-label",
    cancelled ? "Order progress. Cancelled after payment." : `Order progress. ${status}.`
  );
  show("cancelNote", cancelled);

  track.querySelectorAll("li[data-step]").forEach((step) => {
    const index = Number(step.dataset.step);
    const done = knownState && (state === 4 || (cancelled ? index === 0 : index < state));
    const current = knownState && (cancelled ? index === 1 : state < 4 && index === state);

    step.classList.toggle("done", done);
    step.classList.toggle("current", current);
    if (current) {
      step.setAttribute("aria-current", "step");
    } else {
      step.removeAttribute("aria-current");
    }
  });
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

    if (!ethers.isAddress(APP_CONFIG.contractAddress)) {
      throw new Error("The configured Trade contract address is invalid.");
    }
    if (chainId === TARGET_CHAIN_ID) {
      const code = await provider.getCode(APP_CONFIG.contractAddress);
      if (code === "0x") {
        throw new Error(`No contract is deployed at ${APP_CONFIG.contractAddress} on this network.`);
      }
    }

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
    ["actionEdit", "actionOrder", "actionConfirm", "actionDeliver", "actionReceipt", "actionCancel"].forEach((id) => show(id, false));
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

  updateProgress(state);
  $("sItem").textContent = item;
  $("sPrice").textContent = `${ethers.formatEther(price)} ETH`;
  $("sSeller").textContent = shortAddr(seller);
  $("sBuyer").textContent = shortAddr(buyer);
  $("sCourier").textContent = shortAddr(courier);

  const badge = $("sState");
  badge.textContent = STATE_NAMES[state] || "Unknown";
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

  // Pre-fill the edit form with the current listing (but don't overwrite what the seller is typing).
  const editing = document.activeElement === $("itemInput") || document.activeElement === $("priceInput");
  if (!editing) {
    $("itemInput").value = item;
    $("priceInput").value = ethers.formatEther(price);
  }

  // Show only actions the current account can actually perform in the current state.
  show("actionEdit", state === 0 && isSeller);
  show("actionOrder", state === 0 && !isSeller);
  show("actionConfirm", state === 1 && isSeller);
  show("actionDeliver", state === 2 && isCourier);
  show("actionReceipt", state === 3 && isBuyer);
  show("actionCancel", state === 1 && isBuyer);

  const anyVisible = ["actionEdit", "actionOrder", "actionConfirm", "actionDeliver", "actionReceipt", "actionCancel"]
    .some((id) => !$(id).classList.contains("hidden"));
  $("noActions").classList.toggle("hidden", anyVisible);
  $("noActions").textContent = "No actions available for your account in the current state.";
}

async function runTx(label, fn) {
  setTxHash("");
  setStatus(`${label}: waiting for wallet confirmation…`);
  try {
    const [activeAccount] = await provider.send("eth_accounts", []);
    if (!activeAccount || activeAccount.toLowerCase() !== account.toLowerCase()) {
      throw new Error("MetaMask's selected account changed. Reconnect with the intended account and try again.");
    }

    const tx = await fn();
    setTxHash(tx.hash);
    setStatus(`${label}: sent. Waiting for confirmation…`);
    await tx.wait();
    setStatus(`${label}: confirmed.`);
    await refresh();
  } catch (err) {
    console.error(`${label} failed`, err);
    const detail =
      err?.info?.error?.data?.originalError?.message ||
      err?.info?.error?.data?.message ||
      err?.info?.error?.message ||
      err?.error?.data?.originalError?.message ||
      err?.error?.data?.message ||
      err?.error?.message ||
      err?.reason ||
      err?.shortMessage ||
      err?.message ||
      String(err);
    if (err.code === "ACTION_REJECTED" || /rejected/i.test(err.message || "")) {
      setStatus(`${label}: rejected in wallet.`);
    } else if (err.reason) {
      setStatus(`${label}: reverted — ${err.reason}`);
    } else {
      setStatus(`${label}: ${detail}`);
    }
  }
}

// Button handlers
$("connectBtn").addEventListener("click", connect);
$("refreshBtn").addEventListener("click", () => refresh().catch((e) => setStatus(`Refresh failed: ${e.message}`)));
$("orderBtn").addEventListener("click", () => {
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
$("editBtn").addEventListener("click", () => {
  const newItem = $("itemInput").value.trim();
  const priceText = $("priceInput").value.trim();
  if (!newItem) {
    setStatus("Update listing: item name can't be empty.");
    return;
  }
  let newPrice;
  try {
    newPrice = ethers.parseEther(priceText);
  } catch {
    setStatus("Update listing: enter the price in ETH, e.g. 0.25");
    return;
  }
  if (newPrice <= 0n) {
    setStatus("Update listing: price must be greater than 0.");
    return;
  }
  runTx("Update listing", () => contract.updateListing(newItem, newPrice));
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