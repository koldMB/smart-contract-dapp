/* global ethers */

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

const FACTORY_ABI = [
  "function createTrade(string _item, uint256 _price) returns (address tradeAddress)",
  "function getTrades() view returns (address[])",
  "event TradeCreated(address indexed tradeAddress, address indexed seller, string item, uint256 price)"
];

const STATE_NAMES = ["Created", "Ordered", "Confirmed", "Delivered", "Completed", "Cancelled"];
const APP_CONFIG = window.APP_CONFIG;
const TARGET_CHAIN_ID = APP_CONFIG.chainId;

const $ = (id) => document.getElementById(id);

let provider, signer, factory, contract, account, chainId;
let tradeAddresses = [];
let selectedTradeAddress = "";
let transactionPending = false;
let refreshing = false;

function setStatus(msg, variant = "") {
  $("status").textContent = msg;
  const statusBar = $("statusBar");
  statusBar.classList.remove("pending", "ok", "error");
  if (variant) statusBar.classList.add(variant);
}

function setTxHash(hash) {
  const container = $("txHash");
  container.replaceChildren();
  if (!hash) return;

  container.append("tx: ");
  const explorerUrl = APP_CONFIG.transactionExplorerUrl;
  if (explorerUrl && /^0x[a-f\d]{64}$/i.test(hash)) {
    const link = document.createElement("a");
    link.href = `${explorerUrl.replace(/\/+$/, "")}/tx/${hash}`;
    link.textContent = hash;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    container.append(link);
  } else {
    container.append(hash);
  }
}

function show(id, visible) {
  $(id).classList.toggle("hidden", !visible);
}

function updateNetworkUi() {
  const onTargetChain = chainId === TARGET_CHAIN_ID;
  const netChip = $("netChip");

  $("network").textContent = chainId === undefined
    ? "No network"
    : onTargetChain
      ? `${APP_CONFIG.networkName} · ${chainId}`
      : `Chain ${chainId}`;
  netChip.classList.toggle("ok", onTargetChain);
  netChip.classList.toggle("bad", chainId !== undefined && !onTargetChain);

  $("account").textContent = account || "Not connected";
  $("account").title = account || "";
  document.querySelector(".wallet").classList.toggle("connected", Boolean(account));
  show("networkWarning", !onTargetChain && account !== undefined);
  updateListingControls();
}

function setParticipantAddress(id, address) {
  const value = $(id);
  value.textContent = shortAddr(address);
  value.title = address || "";

  const copyButton = document.querySelector(`[data-copy-id="${id}"]`);
  copyButton.dataset.address = address || "";
  copyButton.classList.toggle("hidden", !address || address === ethers.ZeroAddress);
}

function setActionButtonsDisabled(disabled) {
  transactionPending = disabled;
  document.querySelectorAll(".action button").forEach((button) => {
    button.disabled = disabled;
  });
  $("refreshBtn").disabled = disabled;
  $("connectBtn").disabled = disabled;
  updateListingControls();
}

function updateListingControls() {
  const canCreate = Boolean(factory && account && chainId === TARGET_CHAIN_ID);
  $("createListingFields").disabled = !canCreate || transactionPending;
  $("tradeSelect").disabled = !canCreate || tradeAddresses.length === 0 || transactionPending;
  $("createListingHint").classList.toggle("hidden", canCreate);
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

async function connect(requestAccess = true) {
  if (!window.ethereum) {
    setStatus("MetaMask is not installed. Install it to connect your wallet.", "error");
    return;
  }
  try {
    provider = new ethers.BrowserProvider(window.ethereum);
    const accounts = await provider.send(requestAccess ? "eth_requestAccounts" : "eth_accounts", []);
    if (!accounts.length) {
      signer = undefined;
      factory = undefined;
      contract = undefined;
      account = undefined;
      tradeAddresses = [];
      chainId = Number((await provider.getNetwork()).chainId);
      await refresh();
      setStatus("Wallet disconnected.");
      return;
    }

    signer = await provider.getSigner();
    account = await signer.getAddress();

    const net = await provider.getNetwork();
    chainId = Number(net.chainId);
    updateNetworkUi();

    if (!ethers.isAddress(APP_CONFIG.factoryAddress)) {
      throw new Error("The configured TradeFactory address is invalid.");
    }
    if (chainId === TARGET_CHAIN_ID) {
      const code = await provider.getCode(APP_CONFIG.factoryAddress);
      if (code === "0x") {
        throw new Error(`No TradeFactory is deployed at ${APP_CONFIG.factoryAddress} on this network.`);
      }
    }

    factory = new ethers.Contract(APP_CONFIG.factoryAddress, FACTORY_ABI, signer);

    await refresh();
    setStatus(`Connected to ${shortAddr(account)}.`, "ok");
  } catch (err) {
    setStatus(`Connection failed: ${err.message}`, "error");
  }
}

function clearTradeView(message) {
  contract = undefined;
  $("sItem").textContent = message;
  $("sPrice").textContent = "—";
  $("sState").textContent = "No listing";
  $("sState").className = "badge";
  $("roleHint").textContent = "";
  $("itemInput").value = "";
  $("priceInput").value = "";
  document.querySelectorAll(".priceOut").forEach((el) => {
    el.textContent = "";
  });
  ["sSeller", "sBuyer", "sCourier"].forEach((id) => setParticipantAddress(id, ""));
  show("track", false);
  show("cancelNote", false);
  ["actionEdit", "actionOrder", "actionConfirm", "actionDeliver", "actionReceipt", "actionCancel"]
    .forEach((id) => show(id, false));
  $("noActions").classList.remove("hidden");
  $("noActions").textContent = message;
}

function renderTradeOptions(summaries, placeholder = "No listings yet.") {
  const select = $("tradeSelect");
  if (!summaries.length) {
    const alreadyPlaceholder = select.options.length === 1 &&
      select.options[0].value === "" &&
      select.options[0].textContent === placeholder;
    if (!alreadyPlaceholder) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = placeholder;
      select.replaceChildren(option);
    }
    selectedTradeAddress = "";
    return;
  }

  const changed = select.options.length !== summaries.length ||
    summaries.some((summary, index) =>
      select.options[index]?.value !== summary.address ||
      select.options[index]?.textContent !== summary.label
    );
  if (changed) {
    const options = summaries.map(({ address, label }) => {
      const option = document.createElement("option");
      option.value = address;
      option.textContent = label;
      return option;
    });
    select.replaceChildren(...options);
  }

  if (!summaries.some(({ address }) => address === selectedTradeAddress)) {
    selectedTradeAddress = summaries[0].address;
  }
  select.value = selectedTradeAddress;
}

async function refresh({ announce = false } = {}) {
  if (refreshing) return;
  refreshing = true;
  try {
    updateNetworkUi();
    const onTargetChain = chainId === TARGET_CHAIN_ID;

    if (!factory || !onTargetChain) {
      tradeAddresses = [];
      renderTradeOptions([], onTargetChain ? "Connect to load listings." : "Switch to Hardhat Local.");
      show("listingsEmpty", false);
      updateListingControls();
      clearTradeView(onTargetChain
        ? "Connect MetaMask to load listings."
        : "Switch MetaMask to the Hardhat Local network (chain ID 31337).");
      if (announce) setStatus("Connect your wallet on Hardhat Local to refresh listings.");
      return;
    }

    tradeAddresses = Array.from(await factory.getTrades());
    const summaries = await Promise.all(tradeAddresses.map(async (address) => {
      const tradeReader = new ethers.Contract(address, ABI, provider);
      const [item, price, stateRaw] = await Promise.all([
        tradeReader.item(),
        tradeReader.price(),
        tradeReader.state()
      ]);
      const state = Number(stateRaw);
      return {
        address,
        label: `${item} — ${ethers.formatEther(price)} ETH · ${STATE_NAMES[state] || "Unknown"} (${shortAddr(address)})`
      };
    }));

    renderTradeOptions(summaries);
    updateListingControls();
    if (!tradeAddresses.length) {
      show("listingsEmpty", true);
      clearTradeView("No listings yet. Create one to get started.");
      if (announce) setStatus("No listings found. Create one to get started.");
      return;
    }

    show("listingsEmpty", false);
    contract = new ethers.Contract(selectedTradeAddress, ABI, signer);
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
    show("track", true);
    $("sItem").textContent = item;
    $("sPrice").textContent = `${ethers.formatEther(price)} ETH`;
    setParticipantAddress("sSeller", seller);
    setParticipantAddress("sBuyer", buyer);
    setParticipantAddress("sCourier", courier);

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
    $("roleHint").textContent = roleParts.length
      ? `You are: ${roleParts.join(", ")}`
      : "You are not a participant in this trade.";

    const editing = document.activeElement === $("itemInput") || document.activeElement === $("priceInput");
    if (!editing) {
      $("itemInput").value = item;
      $("priceInput").value = ethers.formatEther(price);
    }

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
    if (announce) setStatus("Order status refreshed from the network.", "ok");
  } finally {
    refreshing = false;
  }
}

async function switchNetwork() {
  if (!window.ethereum) {
    setStatus("MetaMask is not installed. Install it to switch networks.", "error");
    return;
  }

  const targetChainId = `0x${TARGET_CHAIN_ID.toString(16)}`;
  const network = {
    chainId: targetChainId,
    chainName: APP_CONFIG.networkName || "Hardhat Local",
    rpcUrls: [APP_CONFIG.rpcUrl || "http://127.0.0.1:8545"],
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }
  };

  setStatus(`Switching to ${network.chainName}…`, "pending");
  try {
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: targetChainId }]
      });
    } catch (err) {
      if (err.code !== 4902) throw err;
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [network]
      });
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: targetChainId }]
      });
    }
    await connect(false);
  } catch (err) {
    setStatus(err.code === 4001 ? "Network switch rejected in MetaMask." : `Network switch failed: ${err.message}`, "error");
  }
}

async function runTx(label, fn, onConfirmed) {
  if (transactionPending) return;
  setActionButtonsDisabled(true);
  setTxHash("");
  setStatus(`${label}: waiting for wallet confirmation…`, "pending");
  try {
    const [activeAccount] = await provider.send("eth_accounts", []);
    if (!activeAccount || activeAccount.toLowerCase() !== account.toLowerCase()) {
      throw new Error("MetaMask's selected account changed. Reconnect with the intended account and try again.");
    }

    const tx = await fn();
    setTxHash(tx.hash);
    setStatus(`${label}: sent. Waiting for confirmation…`, "pending");
    const receipt = await tx.wait();
    setStatus(`${label}: confirmed.`, "ok");
    try {
      if (onConfirmed) await onConfirmed(receipt);
      await refresh();
    } catch (refreshError) {
      console.error(`${label} confirmed, but updating the DApp failed`, refreshError);
      setStatus(`${label}: transaction confirmed, but the DApp could not update: ${refreshError.message}`, "error");
    }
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
      setStatus(`${label}: rejected in wallet.`, "error");
    } else if (err.reason) {
      setStatus(`${label}: reverted — ${err.reason}`, "error");
    } else {
      setStatus(`${label}: ${detail}`, "error");
    }
  } finally {
    setActionButtonsDisabled(false);
  }
}

// Button handlers
$("connectBtn").addEventListener("click", connect);
$("switchBtn").addEventListener("click", switchNetwork);
$("refreshBtn").addEventListener("click", () => {
  refresh({ announce: true }).catch((e) => setStatus(`Refresh failed: ${e.message}`, "error"));
});
$("tradeSelect").addEventListener("change", () => {
  selectedTradeAddress = $("tradeSelect").value;
  refresh().catch((e) => setStatus(`Could not load listing: ${e.message}`, "error"));
});
$("createListingForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const item = $("createItemInput").value.trim();
  const priceText = $("createPriceInput").value.trim();
  if (!item) {
    setStatus("Create listing: item name can't be empty.", "error");
    return;
  }

  let price;
  try {
    price = ethers.parseEther(priceText);
  } catch {
    setStatus("Create listing: enter a valid price in ETH, e.g. 0.25.", "error");
    return;
  }
  if (price <= 0n) {
    setStatus("Create listing: price must be greater than 0.", "error");
    return;
  }

  runTx("Create listing", () => factory.createTrade(item, price), async (receipt) => {
    const factoryAddress = (await factory.getAddress()).toLowerCase();
    const createdEvent = receipt.logs
      .filter((log) => log.address.toLowerCase() === factoryAddress)
      .map((log) => factory.interface.parseLog(log))
      .find((parsed) => parsed && parsed.name === "TradeCreated");
    if (!createdEvent) {
      throw new Error("The new listing address was not present in the factory event.");
    }

    selectedTradeAddress = createdEvent.args.tradeAddress;
    $("createListingForm").reset();
    $("createListingDetails").open = false;
  });
});
$("copySeller").addEventListener("click", () => copyParticipantAddress("sSeller"));
$("copyBuyer").addEventListener("click", () => copyParticipantAddress("sBuyer"));
$("copyCourier").addEventListener("click", () => copyParticipantAddress("sCourier"));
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

async function copyParticipantAddress(id) {
  const address = document.querySelector(`[data-copy-id="${id}"]`).dataset.address;
  if (!address) return;
  try {
    await navigator.clipboard.writeText(address);
    const role = { sSeller: "Seller", sBuyer: "Buyer", sCourier: "Courier" }[id];
    setStatus(`${role} address copied.`, "ok");
  } catch (err) {
    setStatus(`Could not copy address: ${err.message}`, "error");
  }
}

// React to account / network changes from MetaMask
if (window.ethereum) {
  window.ethereum.on("accountsChanged", async () => {
    setStatus("Account changed. Updating wallet…", "pending");
    await connect(false);
  });
  window.ethereum.on("chainChanged", () => {
    // Simplest safe behaviour: reload the page so signer/browser state is fresh.
    window.location.reload();
  });
}

setStatus("Not connected. Click Connect MetaMask.");
window.setInterval(() => {
  if (!factory || transactionPending || document.visibilityState !== "visible") return;
  refresh().catch((err) => {
    console.error("Live order refresh failed", err);
    setStatus(`Live refresh failed: ${err.message}`, "error");
  });
}, 10000);