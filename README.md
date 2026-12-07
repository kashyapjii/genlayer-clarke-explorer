# GenLayer Clarke Explorer

**Live:** https://kashyapjii.github.io/genlayer-clarke-explorer/ · **Bradbury view:** https://kashyapjii.github.io/genlayer-clarke-explorer/?net=bradbury

A familiar, Etherscan-style block explorer for **GenLayer Testnet Clarke** (chain 4221) that also understands **GenLayer consensus**.
EVM explorers show that a validator wallet called `commitVote`. This one shows the GenLayer transaction behind it: its status in the
Optimistic Democracy lifecycle, every round with the leader and each validator's vote, result-hash agreement, appeals, and who got paid.

![Home](docs/screenshot-home.png)

## What's in it

| Page | What it shows |
|---|---|
| **Home** | Big search; stats cards (latest block + tx/min, GenLayer tx count, epoch + live countdown to the next epoch, total stake); **Latest Blocks** and **Latest Transactions** side by side; **Latest GenLayer Transactions** with status badges |
| **GenLayer tx** (`#/tx/<txId>`) | **Overview** – status badge and lifecycle stepper (PENDING → PROPOSING → COMMITTING → REVEALING → ACCEPTED → FINALIZED, side states UNDETERMINED / LEADER_TIMEOUT / APPEAL_* / CANCELED), consensus result (MAJORITY_AGREE, NO_MAJORITY…), execution result, protocol lifecycle (stored vs projected status, next resolution action), sender, Intelligent Contract, activator, leader, timestamps, read-state blocks, calldata · **Consensus** – one table per round (round 0 + appeal rounds): leader, each validator's vote, result-hash groups, votes committed/revealed, appeal bond, rotations left · **Events, Appeals & Fees** – full ConsensusMain event timeline linked to the EVM txs, `AppealStarted` / bond returns / tribunal votes, `UnifiedFeesDistributed` split by role (leader / validator / appellant / sender refund) with shares, receipt-fee estimate and refunds |
| **EVM tx** (`#/tx/<hash>`) | Plain key-value table, method decoded against the ConsensusMain / Staking / validator-wallet ABIs, **revert reason** of failed txs decoded from the GenLayer custom errors (replayed one block earlier), decoded logs, and links to the GenLayer tx IDs it touched |
| **Block** (`#/block/<n>`) | Key-value overview + its transactions (ArbOS system tx labelled) |
| **Address** (`#/address/<a>`) | Balance, nonce, EOA / contract / Intelligent Contract; for a validator wallet: moniker, operator, owner, self / delegated stake, primed epoch, banned, quarantined; GenLayer txs it was involved in |
| **Validators** | Plain table of every validator that joined the deployment: moniker, validator, operator, self stake, delegated, total, status (Primed / Pending / Banned / Quarantined / No stake), primed epoch; filter by name or status |
| **Search** | Block number, address, EVM tx hash, GenLayer tx ID (Clarke, then Bradbury), or validator moniker |

A **deployment switch** (Clarke / Bradbury) sits in the header. Clarke and Bradbury are separate deployments of the same Phase 3 contracts on the
same chain, so every GenLayer view works for both. `?me=0x…` highlights a validator in tables.

Seat economics (42k GEN line, Staking Points, pool share) live in the sister project
[Clarke Seat Tracker](https://kashyapjii.github.io/genlayer-clarke-seat-tracker/) and are linked from validator pages rather than duplicated.

## Clarke right now

At the time of writing Clarke is in **epoch 0 with an active validator set of 0**, and its ConsensusMain has emitted no `NewTransaction` yet,
so the Clarke GenLayer-transaction list is empty and says so. Submissions are being rejected on-chain: e.g. [this `addTransaction`](https://kashyapjii.github.io/genlayer-clarke-explorer/#/tx/0xd0b46f88fdece04e5d7c18725a0c0e4867ea14ebc7759af389000a123827168c) reverts with `TooFewValidatorsForAdmission(0, 5)`, which the explorer decodes. Everything else on Clarke (85 joined validators, stake, epoch countdown, staking
transactions, blocks, addresses) is live. The consensus views are verified on Bradbury today and will show Clarke transactions with no change
the moment the first one lands (both the live tail and the cron indexer already scan Clarke's ConsensusMain).

GenLayer transaction (Overview tab), [live](https://kashyapjii.github.io/genlayer-clarke-explorer/?net=bradbury#/tx/0x2a4a179e8cb7c10f1abd80513e18e0de589bed2c790e5299a68f8305f63f6dfd):

![GenLayer transaction](docs/screenshot-gltx.png)

Consensus tab of an undetermined tx with two appeal rounds (leader timeout in round 0, NO_MAJORITY in round 2), [live](https://kashyapjii.github.io/genlayer-clarke-explorer/?net=bradbury#/tx/0xf20fd5a4fb06208b77a9dbb6df3e75592b963a606784a50027de267041dcce95):

![Consensus rounds](docs/screenshot-consensus.png)

Clarke validators (`?me=` highlights a row):

![Validators](docs/screenshot-validators.png)

## How it works (no server)

| Part | How |
|---|---|
| Blocks, txs, addresses, GenLayer tx detail, rounds, votes, epoch | Read **in the browser** from `https://rpc.testnet-chain.genlayer.com/` (CORS-open). GenLayer tx decoding uses the official **genlayer-js 2.2.0** SDK (`createClient({ chain: testnetClarke })`, `getTransaction`, `advanced.getTransactionLifecycle`); rounds come from `RoundsStorage`; events from `ConsensusMain` logs filtered by the indexed `txId` topic. |
| GenLayer tx list | Cron index (below) merged with a **live tail** of the last ~1,800 blocks of ConsensusMain events in the browser |
| Rate limits | The public RPC is Conduit-hosted and rate-limits per IP, including single calls inside a batch (error -32017). All reads use viem JSON-RPC **batching** (10 per request) and every call retries rate-limit errors with jittered exponential backoff, and a visible notice when throttled. viem + genlayer-js are a self-hosted esbuild bundle (`site/js/vendor/gl.min.js`, rebuild with `npm run build:vendor`; CI checks it is reproducible). |
| Index | `.github/workflows/pages.yml` runs every **30 min**: `scripts/build-index.mjs` scans ConsensusMain logs for both deployments, folds them into one summary per GenLayer tx (`site/data/<net>/gltx.json`, newest 500, plus running counts) and snapshots validators (`site/data/<net>/validators.json`), then deploys `site/` to Pages. The previous index is read back from the live site, so history accumulates without commits. If the RPC rate-limits, the last published files are kept. |

### Contracts (Clarke)

| Contract | Address |
|---|---|
| ConsensusMain | `0xa44222E0beDaB12329557499ae6E555b1c9D02ee` |
| ConsensusData | `0x16Ef1E1EF400A7fE0e572445974b95DA17370de9` |
| ConsensusDataBigRounds | `0xC2a4B9bce84CEE6906B0119F10DA59c1B4f66222` |
| RoundsStorage | `0xefD3b249591a0fBe1cdf6d3b4e36e7D8Dee7d4C4` |
| Staking | `0x711d111510Af2Bb35c3929b709677a1E9f8ffce2` |
| FeeManager | `0xd072dce2439d46C1F972810C6593D744c919b48a` |
| Appeals | `0xd6a836eb592Dd0b216f65bDc954Ca5bCff5DDaa2` |

The rest (TransactionManager, Messages, Queues, Idleness, GhostFactory, GenManager, NFTMinter) and the Bradbury set were resolved from each
deployment's AddressManager and are listed in `site/js/networks.js`.

## Run locally

```bash
npm ci
npm test                 # status/lifecycle folding, fee roles, search, formatting, index file shape
npm run index            # rebuild site/data/* from the RPC (read-only)
npm run serve            # http://localhost:8080
```

## Known limits

- Clarke has no Intelligent Contract transactions yet (see above); Bradbury is used to show the consensus views on real data.
- The GenLayer tx list covers what the indexer has seen since it started (and a 30,000-block window on its first run), not all history.
- Calldata is shown as raw bytes plus readable fragments; full GenLayer calldata decoding against the contract schema is not done.
- Validator stake is a 30-minute snapshot on the Validators table; validator detail pages read live.

## License

MIT — see `LICENSE`. Not affiliated with GenLayer Labs. Read-only: no wallet, no keys, no transactions.
