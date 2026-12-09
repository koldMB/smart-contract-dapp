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