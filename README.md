### Paleistis

```bash
# Terminal A: local chain
npx hardhat node

# Terminal B: deploy (also writes frontend/config.js)
npx hardhat run scripts/deploy.js --network localhost

# Terminal C: serve the static frontend
npx serve frontend
```

Frontendas localhost:3000

## Gas analysis

With the Hardhat node running in Terminal A, run this in another terminal:

```powershell
node .\node_modules\hardhat\internal\cli\cli.js run .\scripts\gas-report.js --network localhost
```

The report deploys three standalone test trades and prints each transaction's receipt gas and effective gas price. These test contracts are not added to the app's factory. The sample gas figures below were measured on Hardhat Local with Solidity 0.8.28; gas usage depends on the compiled contract and compiler settings.

| Action | Contract function | What it changes | Gas used | Estimated fee at 1 gwei |
|---|---|---|---:|---:|
| Buyer orders | `order()` | Stores buyer and `orderedAt`, moves Created → Ordered, and escrows payment | 93,817 | 0.000093817 ETH |
| Seller confirms | `confirmOrder()` | Stores courier and moves Ordered → Confirmed | 55,150 | 0.000055150 ETH |
| Courier marks delivered | `markDelivered()` | Moves Confirmed → Delivered | 29,481 | 0.000029481 ETH |
| Buyer confirms receipt | `confirmReceipt()` | Moves Delivered → Completed and pays seller | 42,219 | 0.000042219 ETH |
| Buyer cancels before confirmation | `cancelBeforeConfirm()` | Moves Ordered → Cancelled and refunds buyer | 37,700 | 0.000037700 ETH |
| Buyer cancels after timeout | `cancelAfterTimeout()` | After five minutes, moves Ordered → Cancelled and refunds buyer | 40,056 | 0.000040056 ETH |

Fee estimate: `gasUsed × effectiveGasPrice`. For the table, assume `effectiveGasPrice = 1 gwei = 1,000,000,000 wei`. For example, `order()` costs `93,817 × 1,000,000,000 = 93,817,000,000,000 wei = 0.000093817 ETH` at that assumed price. Actual effective gas prices printed by the node can vary.

Sample output from one Hardhat Local run (effective gas price varies by block):

```text
order(): Gas used: 93817 | Effective gas price: 1.31258262 gwei
confirmOrder(): Gas used: 55150 | Effective gas price: 1.273631983 gwei
markDelivered(): Gas used: 29481 | Effective gas price: 1.239490864 gwei
confirmReceipt(): Gas used: 42219 | Effective gas price: 1.209583925 gwei
cancelBeforeConfirm(): Gas used: 37700 | Effective gas price: 1.14198251 gwei
cancelAfterTimeout(): Gas used: 40056 | Effective gas price: 1.084160923 gwei
```

Calls to read `item()`, `price()`, or `state()` are `view` calls sent as `eth_call`: the node executes them locally and returns data without including a transaction in a block. They don't consume the caller's ETH or incur an on-chain transaction fee. A `view` call made from inside a state-changing transaction still consumes gas as part of that transaction.

## Versioning note

The `v0.2` Git tag is unchanged. The factory, timeout, and gas-report changes are working-tree additions; do not describe them as part of `v0.2`. No `v0.3` tag is created by these changes.

Run the full suite with:

```powershell
node .\node_modules\hardhat\internal\cli\cli.js test
```

Expected summary: `25 passing`. The original 13 tests from `v0.2` remain unchanged and also pass against the extended contract.