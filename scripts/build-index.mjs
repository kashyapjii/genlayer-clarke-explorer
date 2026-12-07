// Cron indexer (GitHub Actions). Read-only: eth_getLogs / eth_call only, no keys, no transactions.
// Writes per deployment:
//   site/data/<net>/gltx.json        recent GenLayer (Intelligent Contract) transactions folded from consensus events
//   site/data/<net>/validators.json  validator set snapshot (stake, moniker, operator, banned/quarantined/primed, epoch)
// The previous index is pulled from the live Pages site so history accumulates between runs without commits.
import { createPublicClient, http, parseAbi, parseEventLogs, formatEther } from 'viem';
import { testnetClarke, testnetBradbury } from 'genlayer-js/chains';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NETWORKS, CHAIN } from '../site/js/networks.js';
import { VALIDATOR_WALLET } from '../site/js/abis.js';
import * as L from '../site/js/lib.js';

const here = dirname(fileURLToPath(import.meta.url));
const SITE = join(here, '..', 'site');
const PAGES = process.env.PAGES_URL || 'https://kashyapjii.github.io/genlayer-clarke-explorer/';
const RPC = process.env.RPC || CHAIN.rpc;
const WINDOW = BigInt(process.env.WINDOW || 30000); // max blocks scanned per run per deployment
const ONLY = process.env.ONLY; // e.g. ONLY=clarke
const SDK = { testnetClarke, testnetBradbury };
const SCHEMA = 2; // bump to force a fresh rescan of the window when the folding logic changes
const WALLET = parseAbi(VALIDATOR_WALLET);

const client = createPublicClient({ transport: http(RPC, { batch: { batchSize: 20, wait: 30 }, retryCount: 2, retryDelay: 3000, timeout: 45000 }) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (o) => JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 1);

async function retry(fn, n = 5) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= n) throw e; const rl = /429|Rate Limit/i.test(String(e.details || e.message)); await sleep((rl ? 4000 : 1500) * (i + 1)); }
  }
}

async function previous(net) {
  try {
    const r = await fetch(`${PAGES}data/${net}/gltx.json?t=${Date.now()}`);
    if (r.ok) return await r.json();
  } catch { /* first run */ }
  const local = join(SITE, 'data', net, 'gltx.json');
  return existsSync(local) ? JSON.parse(readFileSync(local, 'utf8')) : null;
}

async function scanLogs(address, from, to) {
  const out = [];
  let step = 2000n;
  for (let s = from; s <= to;) {
    const e = s + step - 1n > to ? to : s + step - 1n;
    try {
      out.push(...(await retry(() => client.getLogs({ address, fromBlock: s, toBlock: e }), 3)));
      s = e + 1n;
    } catch (err) {
      if (step <= 250n) throw err;
      step /= 2n;
    }
    await sleep(120);
  }
  return out;
}

async function indexTxs(net, latest) {
  const N = NETWORKS[net];
  const abi = SDK[N.sdkChain].consensusMainContract.abi;
  let prev = await previous(net);
  if (prev && prev.schema !== SCHEMA) prev = null;
  const floor = latest - WINDOW;
  let from = prev?.lastScannedBlock ? BigInt(prev.lastScannedBlock) + 1n : (N.deployBlock ? BigInt(N.deployBlock) : floor);
  if (from < floor) from = floor;
  if (N.deployBlock && from < BigInt(N.deployBlock)) from = BigInt(N.deployBlock);
  const raw = from <= latest ? await scanLogs(N.contracts.ConsensusMain, from, latest) : [];
  const decoded = parseEventLogs({ abi, logs: raw, strict: false });
  const fresh = L.summarizeEvents(decoded);
  // carry earlier partial summaries forward so status keeps folding across runs
  const prevMap = Object.fromEntries((prev?.txs || []).map((t) => [t.txId, t]));
  const folded = L.summarizeEvents(decoded, prevMap);
  const touched = Object.fromEntries(Object.keys(fresh).map((k) => [k, folded[k]]));
  const txs = L.mergeIndex(prev?.txs || [], touched, 500);
  const newCreated = decoded.filter((d) => d.eventName === 'NewTransaction').length;
  const counts = { ...(prev?.counts || {}) };
  const bump = (k, n) => { counts[k] = (counts[k] || 0) + n; };
  bump('newTransactions', newCreated);
  bump('finalized', decoded.filter((d) => d.eventName === 'TransactionFinalized').length);
  bump('accepted', decoded.filter((d) => d.eventName === 'TransactionAccepted').length);
  bump('appeals', decoded.filter((d) => d.eventName === 'AppealStarted').length);
  bump('undetermined', decoded.filter((d) => d.eventName === 'TransactionUndetermined').length);
  bump('leaderTimeouts', decoded.filter((d) => d.eventName === 'TransactionLeaderTimeout').length);
  bump('votesRevealed', decoded.filter((d) => d.eventName === 'VoteRevealed').length);
  const fees = decoded.filter((d) => d.eventName === 'UnifiedFeesDistributed').reduce((s, d) => s + d.args.amounts.reduce((a, x) => a + x, 0n), 0n);
  counts.feesDistributedWei = (BigInt(counts.feesDistributedWei || 0) + fees).toString();
  const out = {
    generatedAt: new Date().toISOString(),
    schema: SCHEMA,
    net,
    countingSince: prev?.countingSince ?? Number(from),
    lastScannedBlock: Number(latest),
    counts,
    txs,
  };
  writeOut(net, 'gltx.json', out);
  console.log(`${net}: scanned ${from}-${latest}, ${raw.length} logs, ${Object.keys(fresh).length} txs touched, index ${txs.length}`);
}

async function indexValidators(net, latest) {
  const N = NETWORKS[net];
  const S = SDK[N.sdkChain].stakingContract;
  const r = (functionName, args = []) => retry(() => client.readContract({ address: S.address, abi: S.abi, functionName, args }));
  const [epoch, epochOdd, epochEven, zeroMin, minDur, vMin, count, selectable] = await Promise.all([
    r('epoch'), r('epochOdd'), r('epochEven'), r('epochZeroMinDuration'), r('epochMinDuration'), r('validatorMinStake'), r('validatorsJoinedCount'), r('selectableValidators').catch(() => []),
  ]);
  const quarantine = await r('getValidatorQuarantineList').catch(() => []);
  const qSet = new Set((Array.isArray(quarantine) ? quarantine : []).map((x) => String(x.validator ?? x).toLowerCase()));
  const addrs = [];
  for (let s = 0n; s < count; s += 100n) addrs.push(...(await r('getValidatorsJoined', [s, 100n])));
  const list = [...new Set(addrs.map((a) => a.toLowerCase()))].filter((a) => !/^0x0{40}$/.test(a));
  const active = new Set((selectable || []).map((a) => a.toLowerCase()));
  // identity/operator reads can be throttled; fall back to the last published snapshot for those fields
  let prevV = null;
  try { const r = await fetch(`${PAGES}data/${net}/validators.json?t=${Date.now()}`); if (r.ok) prevV = await r.json(); } catch { /* first run */ }
  const prevBy = new Map((prevV?.validators || []).map((x) => [x.address, x]));
  const rows = [];
  for (let i = 0; i < list.length; i += 5) {
    const chunk = list.slice(i, i + 5);
    const res = await Promise.all(chunk.map(async (a) => {
      const [view, banned, identity, operator] = await Promise.all([
        r('validatorView', [a]),
        r('isValidatorBanned', [a]).catch(() => false),
        retry(() => client.readContract({ address: a, abi: WALLET, functionName: 'getIdentity' }), 4).catch(() => null),
        retry(() => client.readContract({ address: a, abi: WALLET, functionName: 'operator' }), 4).catch(() => null),
      ]);
      const self = Number(formatEther(view.vStake + view.vDeposit - view.vWithdrawal));
      const delegated = Number(formatEther(view.dStake));
      const p = prevBy.get(a);
      return {
        address: a,
        moniker: identity ? identity.moniker || '' : p?.moniker || '',
        website: identity ? identity.website || '' : p?.website || '',
        twitter: identity ? identity.twitter || '' : p?.twitter || '',
        operator: operator ? operator.toLowerCase() : p?.operator ?? null,
        vStake: Number(formatEther(view.vStake)), vDeposit: Number(formatEther(view.vDeposit)), vWithdrawal: Number(formatEther(view.vWithdrawal)),
        self, delegated, total: self + delegated,
        ePrimed: Number(view.ePrimed), eBanned: Number(view.eBanned), banned: Boolean(banned), quarantined: qSet.has(a), active: active.has(a),
        status: L.validatorStatus({ banned, quarantined: qSet.has(a), ePrimed: view.ePrimed, self, epoch }),
      };
    }));
    rows.push(...res);
    await sleep(Number(process.env.PACE_MS || 700));
  }
  rows.sort((x, y) => y.total - x.total);
  const ep = epoch % 2n === 0n ? epochEven : epochOdd;
  const out = {
    generatedAt: new Date().toISOString(),
    net,
    block: Number(latest),
    epoch: { current: Number(epoch), start: Number(ep[0]), nextEarliest: L.nextEpochAt(epoch, ep[0], zeroMin, minDur), activeValidators: active.size },
    params: { validatorMinStake: Number(formatEther(vMin)) },
    totals: {
      validators: rows.length,
      selfStake: rows.reduce((s, x) => s + x.self, 0),
      delegated: rows.reduce((s, x) => s + x.delegated, 0),
      totalStake: rows.reduce((s, x) => s + x.total, 0),
      banned: rows.filter((x) => x.banned).length,
      quarantined: rows.filter((x) => x.quarantined).length,
    },
    validators: rows,
  };
  writeOut(net, 'validators.json', out);
  console.log(`${net}: ${rows.length} validators, epoch ${out.epoch.current}, active ${active.size}`);
}

function writeOut(net, file, obj) {
  const p = join(SITE, 'data', net, file);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, json(obj));
}

// On failure keep the last published file so the site never loses data.
async function keepLive(net, file) {
  try {
    const r = await fetch(`${PAGES}data/${net}/${file}?t=${Date.now()}`);
    if (r.ok) { writeOut(net, file, await r.json()); console.log(`${net}: kept live ${file}`); }
  } catch { /* nothing published yet */ }
}

const latest = await retry(() => client.getBlockNumber());
let failed = 0;
for (const net of Object.keys(NETWORKS)) {
  if (ONLY && ONLY !== net) continue;
  for (const job of [indexTxs, indexValidators]) {
    try { await job(net, latest); } catch (e) {
      failed++;
      await keepLive(net, job === indexTxs ? 'gltx.json' : 'validators.json'); console.error(`${net} ${job.name} failed:`, e.shortMessage || e.message, e.details || "", (e.metaMessages || []).join(" ").slice(0, 300)); }
  }
}
process.exit(failed ? 1 : 0);
