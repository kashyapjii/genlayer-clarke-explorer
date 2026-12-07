// GenLayer Clarke Explorer — client-side, read-only. All chain reads go straight from the browser to the public RPC.
import * as V from './vendor/gl.min.js';
import * as L from './lib.js';
import { NETWORKS, CHAIN, knownContracts, SEAT_TRACKER } from './networks.js';
import { ROUNDS_STORAGE, VALIDATOR_WALLET, BIG_ROUNDS } from './abis.js';

const params = new URLSearchParams(location.search);
const NET = NETWORKS[params.get('net')] ? params.get('net') : 'clarke';
const N = NETWORKS[NET];
const OTHER = NET === 'clarke' ? 'bradbury' : 'clarke';
const ME = (params.get('me') || '').toLowerCase();
const SDK = { testnetClarke: V.testnetClarke, testnetBradbury: V.testnetBradbury };
const MAIN_ABI = SDK[N.sdkChain].consensusMainContract.abi;
const STAKING_ABI = SDK[N.sdkChain].stakingContract.abi;
const RS_ABI = V.parseAbi(ROUNDS_STORAGE);
const BR_ABI = V.parseAbi(BIG_ROUNDS);
const WALLET_ABI = V.parseAbi(VALIDATOR_WALLET);
const KNOWN = knownContracts();

// ---------- RPC (batched, rate-limit aware) ----------
let rlNotice = 0;
const transport = V.http(CHAIN.rpc, {
  batch: { batchSize: 10, wait: 40 }, retryCount: 4, retryDelay: 2500, timeout: 30000,
  onFetchResponse(res) { if (res.status === 429) { rlNotice = Date.now(); showWarn(); } },
});
const rpc = V.createPublicClient({ transport });
// Conduit's public RPC rate-limits individual calls inside a batch (JSON-RPC error -32017), which viem does not retry.
// Retry those with jittered exponential backoff so a throttled element never fails a whole page.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isRateLimit = (e) => { for (let x = e; x; x = x.cause) if (/rate limit|429|-32017/i.test(String(x.details || x.message || ''))) return true; return false; };
function withRetry(fn, tries = 6) {
  return async (...a) => {
    for (let i = 0; ; i++) {
      try { return await fn(...a); } catch (e) {
        if (!isRateLimit(e) || i >= tries) throw e;
        rlNotice = Date.now(); showWarn();
        await sleep(700 * 2 ** i + Math.random() * 600);
      }
    }
  };
}
for (const k of ['readContract', 'getBlock', 'getBlockNumber', 'getLogs', 'request', 'getTransaction', 'getTransactionReceipt', 'getBalance', 'getTransactionCount', 'getCode']) rpc[k] = withRetry(rpc[k].bind(rpc));
const glClients = {};
const gl = (net) => {
  if (!glClients[net]) {
    const c = V.createClient({ chain: SDK[NETWORKS[net].sdkChain] });
    c.getTransaction = withRetry(c.getTransaction.bind(c));
    if (c.advanced?.getTransactionLifecycle) c.advanced.getTransactionLifecycle = withRetry(c.advanced.getTransactionLifecycle.bind(c.advanced));
    glClients[net] = c;
  }
  return glClients[net];
};

function showWarn() {
  const el = document.getElementById('rpcWarn');
  el.textContent = 'The public GenLayer RPC is rate-limiting requests from your connection. Reads are being retried automatically; some values may load slowly.';
  el.classList.remove('hidden');
  clearTimeout(showWarn.t); showWarn.t = setTimeout(() => el.classList.add('hidden'), 20000);
}

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 0) => Number(n ?? 0).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const q = (extra = '') => `?net=${NET}${ME ? '&me=' + ME : ''}${extra}`;
const href = (path) => `${q()}#${path}`;
const nowS = () => Math.floor(Date.now() / 1000);
const big = (x) => JSON.stringify(x, (k, v) => (typeof v === 'bigint' ? v.toString() : v));
let validatorsSnap = null; // per-net validators.json
let glIndex = null; // per-net gltx.json

function nameOf(addr) {
  const a = String(addr || '').toLowerCase();
  if (KNOWN[a]) return `${KNOWN[a].name}${KNOWN[a].net ? ' (' + NETWORKS[KNOWN[a].net].name.replace('Testnet ', '') + ')' : ''}`;
  const v = validatorsSnap?.byAddr?.get(a);
  if (v?.moniker) return `${v.moniker} (validator)`;
  const op = validatorsSnap?.byOperator?.get(a);
  if (op) return `${op.moniker || L.short(op.address)} (operator)`;
  const o = otherNames.get(a);
  if (o) return `${o.v.moniker || L.short(o.v.address)} (${NETWORKS[OTHER].name.replace('Testnet ', '')} ${o.kind})`;
  return '';
}
function addrLink(addr, { full = false } = {}) {
  if (!addr) return '<span class="muted">—</span>';
  const label = nameOf(addr);
  const text = full ? addr : label || L.short(addr, 10);
  return `<a class="mono" href="${href('/address/' + addr)}" title="${esc(addr)}">${esc(text)}</a>${full && label ? ` <span class="pill">${esc(label)}</span>` : ''}`;
}
const blockLink = (n) => `<a href="${href('/block/' + n)}">${fmt(n)}</a>`;
const txLink = (h, n = 14) => `<a class="mono" href="${href('/tx/' + h)}" title="${esc(h)}">${esc(L.short(h, n))}</a>`;
const badge = (s) => `<span class="badge ${L.statusTone(s)}">${esc(L.statusName(s))}</span>`;
const kv = (rows) => `<div class="tbl-wrap"><table class="kv">${rows.filter(Boolean).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('')}</table></div>`;
const dateOf = (ts) => (Number(ts) ? new Date(Number(ts) * 1000).toLocaleString() : '—');
const when = (ts) => (Number(ts) ? `${L.timeAgo(ts, nowS())} <span class="muted">(${dateOf(ts)})</span>` : '—');

function decodeInput(to, input) {
  if (!input || input === '0x') return null;
  const abis = [['ConsensusMain', SDK.testnetClarke.consensusMainContract.abi], ['Staking', SDK.testnetClarke.stakingContract.abi], ['ValidatorWallet', WALLET_ABI]];
  for (const [n, abi] of abis) {
    try { const d = V.decodeFunctionData({ abi, data: input }); return { contract: n, name: d.functionName, args: d.args }; } catch { /* next */ }
  }
  if (input.startsWith('0x6bf6a42d')) return { contract: 'ArbOS', name: 'startBlock', args: [] };
  return { contract: null, name: input.slice(0, 10), args: [] };
}
function decodeLogs(logs) {
  const out = [];
  for (const l of logs) {
    const k = KNOWN[l.address.toLowerCase()];
    let d = null;
    for (const abi of [SDK.testnetClarke.consensusMainContract.abi, SDK.testnetClarke.stakingContract.abi]) {
      try { const [x] = V.parseEventLogs({ abi, logs: [l], strict: false }); if (x?.eventName) { d = x; break; } } catch { /* next */ }
    }
    out.push({ log: l, known: k, decoded: d });
  }
  return out;
}

async function loadJSON(path, net = NET) {
  try { const r = await fetch(`./data/${net}/${path}?t=${Math.floor(Date.now() / 60000)}`); return r.ok ? await r.json() : null; } catch { return null; }
}
// Validators of the other deployment, only for labelling addresses (the chain is shared).
let otherNames = new Map();
async function ensureSnapshots() {
  if (!validatorsSnap) {
    const v = await loadJSON('validators.json');
    validatorsSnap = v || { validators: [], totals: {}, epoch: {} };
    validatorsSnap.byAddr = new Map(validatorsSnap.validators.map((x) => [x.address, x]));
    validatorsSnap.byOperator = new Map(validatorsSnap.validators.filter((x) => x.operator).map((x) => [x.operator, x]));
  }
  if (!glIndex) {
    const [g, o] = await Promise.all([loadJSON('gltx.json'), loadJSON('validators.json', OTHER)]);
    glIndex = g || { txs: [], counts: {} };
    for (const v of o?.validators || []) { otherNames.set(v.address, { v, kind: 'validator' }); if (v.operator) otherNames.set(v.operator, { v, kind: 'operator' }); }
  }
}

// Live tail of consensus events (last ~1,800 blocks) merged over the cron index.
async function liveGlTxs(latest) {
  try {
    const logs = await rpc.getLogs({ address: N.contracts.ConsensusMain, fromBlock: latest - 1800n, toBlock: latest });
    const dec = V.parseEventLogs({ abi: MAIN_ABI, logs, strict: false });
    const base = Object.fromEntries(glIndex.txs.map((t) => [t.txId, t]));
    const folded = L.summarizeEvents(dec.filter((d) => {
      const id = String(d.args?.txId || '').toLowerCase();
      return !base[id] || Number(d.blockNumber) > base[id].lastBlock;
    }), base);
    return L.latestTxs(folded, 500);
  } catch { return glIndex.txs; }
}

// ---------- epoch & stake (live) ----------
async function liveEpoch() {
  const S = { address: N.contracts.Staking, abi: STAKING_ABI };
  const [epoch, odd, even, zero, min, active] = await Promise.all([
    rpc.readContract({ ...S, functionName: 'epoch' }), rpc.readContract({ ...S, functionName: 'epochOdd' }),
    rpc.readContract({ ...S, functionName: 'epochEven' }), rpc.readContract({ ...S, functionName: 'epochZeroMinDuration' }),
    rpc.readContract({ ...S, functionName: 'epochMinDuration' }), rpc.readContract({ ...S, functionName: 'selectableValidatorsCount' }),
  ]);
  const ep = epoch % 2n === 0n ? even : odd;
  return { epoch: Number(epoch), start: Number(ep[0]), next: L.nextEpochAt(epoch, ep[0], zero, min), active: Number(active) };
}

// ---------- pages ----------
let timers = [];
function clearTimers() { timers.forEach(clearInterval); timers = []; }
const app = () => $('#app');

async function pageHome() {
  await ensureSnapshots();
  app().innerHTML = `
  <div class="card"><div class="stats">
    <div class="stat"><div class="l">Latest block</div><div class="v" id="sBlock">…</div><div class="s" id="sBlockS">chain 4221 (shared by Clarke and Bradbury)</div></div>
    <div class="stat"><div class="l">GenLayer txs (${esc(N.name)})</div><div class="v" id="sTx">…</div><div class="s" id="sTxS"></div></div>
    <div class="stat"><div class="l">Epoch (${esc(N.name)})</div><div class="v" id="sEpoch">…</div><div class="s" id="sEpochS"></div></div>
    <div class="stat"><div class="l">Total stake</div><div class="v" id="sStake">…</div><div class="s" id="sStakeS"></div></div>
  </div></div>
  <div class="cols">
    <div class="card"><h2>Latest Blocks</h2><ul class="list" id="lBlocks"><li class="empty">Loading…</li></ul><div class="card-f"><a href="${href('/blocks')}">View all blocks →</a></div></div>
    <div class="card"><h2>Latest Transactions</h2><ul class="list" id="lTxs"><li class="empty">Loading…</li></ul><div class="card-f"><a href="${href('/txs')}">View all transactions →</a></div></div>
  </div>
  <div class="card"><h2>Latest GenLayer Transactions <span class="muted small">Intelligent Contract txs on ${esc(N.name)}, with consensus status</span></h2><div id="lGl"><div class="empty">Loading…</div></div><div class="card-f"><a href="${href('/gl')}">View all GenLayer transactions →</a></div></div>`;

  const t = validatorsSnap.totals || {};
  $('#sStake').textContent = t.totalStake != null ? `${fmt(t.totalStake)} GEN` : '—';
  $('#sStakeS').innerHTML = t.validators != null ? `${fmt(t.validators)} validators · self ${fmt(t.selfStake)} · delegated ${fmt(t.delegated)} <span title="cron snapshot">(${esc(ago(validatorsSnap.generatedAt))})</span>` : 'snapshot not available yet';
  let blocks = [];
  let nextAt = null;
  const tickEpoch = () => { if (nextAt) { const s = nextAt - nowS(); $('#sEpochS') && ($('#sEpochS').innerHTML = s > 0 ? `next epoch earliest in <b>${L.formatCountdown(s)}</b>` : 'next epoch can start now (needs an advance tx)'); } };
  async function refresh() {
    const latest = await rpc.getBlockNumber();
    const have = new Set(blocks.map((b) => b.number));
    const want = [...Array(20)].map((_, i) => latest - BigInt(i)).filter((n) => n >= 0n && !have.has(n));
    const got = [];
    for (let i = 0; i < want.length; i += 10) { // small batches: one throttled block must not sink the whole page
      const r = await Promise.allSettled(want.slice(i, i + 10).map((n) => rpc.getBlock({ blockNumber: n, includeTransactions: true })));
      got.push(...r.filter((x) => x.status === 'fulfilled').map((x) => x.value));
    }
    blocks = [...got, ...blocks].sort((a, b) => Number(b.number - a.number)).slice(0, 20);
    if (!blocks.length) throw new Error('no blocks yet');
    $('#sBlock').innerHTML = blockLink(Number(latest));
    $('#sBlockS').innerHTML = `${L.timeAgo(blocks[0].timestamp, nowS())} · ${fmt(L.txPerMinute(blocks), 1)} tx/min (last ${blocks.length} blocks)`;
    $('#lBlocks').innerHTML = blocks.slice(0, 10).map((b) => {
      const user = b.transactions.filter((x) => !L.isSystemTx(x));
      return `<li><div class="ico">Bk</div><div>${blockLink(Number(b.number))}<div class="muted small">${L.timeAgo(b.timestamp, nowS())}</div></div>
        <div class="trunc">Sequencer <span class="mono muted">${esc(L.short(b.miner))}</span><div class="small">${user.length} txn${user.length === 1 ? '' : 's'}</div></div>
        <div><span class="pill">${fmt(Number(b.gasUsed))} gas</span></div></li>`;
    }).join('');
    const txs = blocks.flatMap((b) => b.transactions.filter((x) => !L.isSystemTx(x)).map((x) => ({ ...x, ts: b.timestamp }))).slice(0, 10);
    $('#lTxs').innerHTML = txs.map((x) => {
      const d = decodeInput(x.to, x.input);
      const dep = KNOWN[String(x.to).toLowerCase()]?.net || validatorsDep(x.to);
      return `<li><div class="ico">Tx</div><div>${txLink(x.hash, 12)}<div class="muted small">${L.timeAgo(x.ts, nowS())}</div></div>
        <div class="trunc">From ${addrLink(x.from)}<div class="small trunc">To ${addrLink(x.to)}</div></div>
        <div><span class="pill" title="method">${esc(d?.name || 'transfer')}</span>${dep ? `<div class="small muted">${esc(NETWORKS[dep].name.replace('Testnet ', ''))}</div>` : ''}</div></li>`;
    }).join('') || '<li class="empty">No user transactions in the latest blocks.</li>';
    const gtx = await liveGlTxs(latest);
    renderGlList($('#lGl'), gtx.slice(0, 10), true);
    const c = glIndex.counts || {};
    $('#sTx').textContent = fmt(Math.max(c.newTransactions || 0, gtx.length));
    $('#sTxS').innerHTML = `${fmt(c.finalized || 0)} finalized · ${fmt(c.appeals || 0)} appeals · ${fmt(c.undetermined || 0)} undetermined${glIndex.countingSince ? ` <span title="counted by the cron indexer since this block">(since #${fmt(glIndex.countingSince)})</span>` : ''}`;
  }
  async function refreshEpoch() {
    const e = await liveEpoch();
    nextAt = e.next;
    $('#sEpoch').textContent = fmt(e.epoch);
    tickEpoch();
    $('#sEpochS').insertAdjacentHTML('beforeend', `<br>active validator set: ${fmt(e.active)}`);
  }
  let busy = false;
  const safeRefresh = async () => {
    if (busy) return; busy = true;
    try { await refresh(); } catch (e) {
      console.warn('home refresh', e);
      if (!blocks.length) { $('#lBlocks').innerHTML = $('#lTxs').innerHTML = '<li class="empty">Waiting for the public RPC (rate-limited), retrying…</li>'; setTimeout(safeRefresh, 4000); }
    } finally { busy = false; }
  };
  await Promise.allSettled([safeRefresh(), refreshEpoch()]);
  timers.push(setInterval(safeRefresh, 15000));
  timers.push(setInterval(() => { tickEpoch(); }, 1000));
  timers.push(setInterval(() => refreshEpoch().catch(() => {}), 120000));
}
function validatorsDep(addr) { const a = String(addr).toLowerCase(); return validatorsSnap?.byAddr?.get(a) ? NET : otherNames.get(a)?.kind === 'validator' ? OTHER : null; }
function ago(iso) { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; }

function renderGlList(el, list, compact) {
  if (!list.length) {
    el.innerHTML = `<div class="note">No Intelligent Contract transactions have been seen on <b>${esc(N.name)}</b> in the indexed range yet.${NET === 'clarke' ? ` Clarke is in epoch ${esc(validatorsSnap?.epoch?.current ?? 0)} with an active validator set of ${esc(validatorsSnap?.epoch?.activeValidators ?? 0)}, so its consensus contracts have not processed a transaction yet${(validatorsSnap?.epoch?.activeValidators ?? 0) < 5 ? `: with fewer than 5 active validators ConsensusMain rejects submissions with <code>TooFewValidatorsForAdmission</code> (example: ${txLink('0xd0b46f88fdece04e5d7c18725a0c0e4867ea14ebc7759af389000a123827168c', 10)})` : ''}. This list fills in automatically when the first one lands. To see the consensus views working on live data now, switch to <a href="?net=bradbury#/gl">Testnet Bradbury</a> (same contracts, same chain).` : ''}</div>`;
    return;
  }
  el.innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>GenLayer Tx ID</th><th>Status</th><th>Intelligent Contract</th><th>Leader</th><th class="num">Votes</th><th class="num">Appeals</th><th>Block</th>${compact ? '' : '<th class="num">Fees distributed (GEN)</th>'}</tr></thead><tbody>
  ${list.map((t) => `<tr><td>${txLink(t.txId, 12)}</td><td>${badge(t.status)}${t.undetermined && t.status !== 'UNDETERMINED' ? ' <span class="pill" title="a round ended UNDETERMINED">undetermined</span>' : ''}${t.rotations ? ` <span class="pill" title="leader rotations">↻${t.rotations}</span>` : ''}</td><td>${addrLink(t.recipient)}</td><td>${addrLink(t.leader)}</td><td class="num">${fmt(t.votesRevealed)}</td><td class="num">${t.appeals ? `<span class="badge appeal">${t.appeals}</span>` : '0'}</td><td>${blockLink(t.lastBlock)}</td>${compact ? '' : `<td class="num">${L.fmtGen(t.feesDistributed, 6)}</td>`}</tr>`).join('')}
  </tbody></table></div>`;
}

async function pageGl() {
  await ensureSnapshots();
  app().innerHTML = `<div class="page-h"><h1>GenLayer Transactions</h1><span class="muted">${esc(N.name)} · Intelligent Contract transactions folded from ConsensusMain events</span></div>
  <div class="card"><div class="toolbar">Status <select id="fs"><option value="">All</option>${['PENDING', 'PROPOSING', 'COMMITTING', 'REVEALING', 'ACCEPTED', 'FINALIZED', 'UNDETERMINED', 'APPEALED', 'LEADER_TIMEOUT', 'CANCELED'].map((s) => `<option>${s}</option>`).join('')}</select>
  <span class="muted small" id="cnt"></span></div><div id="gll"><div class="empty">Loading…</div></div></div>`;
  const latest = await rpc.getBlockNumber();
  const all = await liveGlTxs(latest);
  const draw = () => {
    const f = $('#fs').value;
    const list = all.filter((t) => !f || (f === 'APPEALED' ? t.appeals > 0 : f === 'UNDETERMINED' ? (t.status === f || t.undetermined) : t.status === f));
    $('#cnt').textContent = `${fmt(list.length)} of ${fmt(all.length)} indexed transactions (newest first)`;
    if (!list.length && all.length) { $('#gll').innerHTML = `<div class="empty">No indexed transaction matches “${esc(f)}”.</div>`; return; }
    renderGlList($('#gll'), list.slice(0, 200), false);
  };
  $('#fs').onchange = draw; draw();
}

async function pageBlocks() {
  app().innerHTML = `<div class="page-h"><h1>Blocks</h1><span class="muted">latest 25 on chain 4221</span></div><div class="card"><div id="bl" class="empty">Loading…</div></div>`;
  const latest = await rpc.getBlockNumber();
  const bs = await Promise.all([...Array(25)].map((_, i) => rpc.getBlock({ blockNumber: latest - BigInt(i) })));
  $('#bl').outerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Block</th><th>Age</th><th class="num">Txns</th><th>Sequencer</th><th class="num">Gas used</th><th class="num">Base fee (gwei)</th></tr></thead><tbody>
  ${bs.map((b) => `<tr><td>${blockLink(Number(b.number))}</td><td>${L.timeAgo(b.timestamp, nowS())}</td><td class="num">${b.transactions.length - 1}</td><td class="mono">${esc(L.short(b.miner))}</td><td class="num">${fmt(Number(b.gasUsed))}</td><td class="num">${fmt(Number(b.baseFeePerGas ?? 0n) / 1e9, 3)}</td></tr>`).join('')}</tbody></table></div>`;
}

async function pageTxs() {
  await ensureSnapshots();
  app().innerHTML = `<div class="page-h"><h1>Transactions</h1><span class="muted">user transactions in the latest 25 blocks (ArbOS system txs hidden)</span></div><div class="card"><div id="tl" class="empty">Loading…</div></div>`;
  const latest = await rpc.getBlockNumber();
  const bs = await Promise.all([...Array(25)].map((_, i) => rpc.getBlock({ blockNumber: latest - BigInt(i), includeTransactions: true })));
  const txs = bs.flatMap((b) => b.transactions.filter((x) => !L.isSystemTx(x)).map((x) => ({ ...x, ts: b.timestamp })));
  $('#tl').outerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Txn hash</th><th>Method</th><th>Block</th><th>Age</th><th>From</th><th>To</th><th class="num">Value (GEN)</th></tr></thead><tbody>
  ${txs.map((x) => `<tr><td>${txLink(x.hash, 12)}</td><td><span class="pill">${esc(decodeInput(x.to, x.input)?.name || 'transfer')}</span></td><td>${blockLink(Number(x.blockNumber))}</td><td>${L.timeAgo(x.ts, nowS())}</td><td>${addrLink(x.from)}</td><td>${addrLink(x.to)}</td><td class="num">${L.fmtGen(x.value)}</td></tr>`).join('')}</tbody></table></div>`;
}

async function pageBlock(n) {
  await ensureSnapshots();
  const b = await rpc.getBlock({ blockNumber: BigInt(n), includeTransactions: true });
  const user = b.transactions.filter((x) => !L.isSystemTx(x));
  app().innerHTML = `<div class="page-h"><h1>Block</h1><span class="mono">#${fmt(Number(b.number))}</span></div>
  <div class="card"><h2>Overview</h2>${kv([
    ['Block height', `${fmt(Number(b.number))} &nbsp; <a href="${href('/block/' + (Number(b.number) - 1))}">‹ prev</a> · <a href="${href('/block/' + (Number(b.number) + 1))}">next ›</a>`],
    ['Timestamp', when(b.timestamp)],
    ['Transactions', `${user.length} user transaction${user.length === 1 ? '' : 's'} + ${b.transactions.length - user.length} ArbOS system tx`],
    ['Sequencer', `<span class="mono">${esc(b.miner)}</span>`],
    ['Gas used', `${fmt(Number(b.gasUsed))} of ${fmt(Number(b.gasLimit))}`],
    ['Base fee per gas', `${fmt(Number(b.baseFeePerGas ?? 0n) / 1e9, 4)} gwei`],
    ['Block hash', `<span class="mono">${esc(b.hash)}</span>`],
    ['Parent hash', `<a class="mono" href="${href('/block/' + (Number(b.number) - 1))}">${esc(b.parentHash)}</a>`],
    ['State root', `<span class="mono">${esc(b.stateRoot)}</span>`],
  ])}</div>
  <div class="card"><h2>Transactions</h2><div class="tbl-wrap"><table><thead><tr><th>Txn hash</th><th>Method</th><th>From</th><th>To</th><th class="num">Value (GEN)</th></tr></thead><tbody>
  ${b.transactions.map((x) => `<tr><td>${txLink(x.hash, 14)}</td><td><span class="pill">${esc(decodeInput(x.to, x.input)?.name || 'transfer')}</span></td><td>${addrLink(x.from)}</td><td>${addrLink(x.to)}</td><td class="num">${L.fmtGen(x.value)}</td></tr>`).join('')}</tbody></table></div></div>`;
}

async function pageHash(h) {
  await ensureSnapshots();
  app().innerHTML = `<div class="card pad">Looking up <span class="mono">${esc(h)}</span>…</div>`;
  const evm = await rpc.getTransaction({ hash: h }).catch(() => null);
  if (evm) return pageEvmTx(evm);
  for (const net of [NET, OTHER]) {
    const t = await gl(net).getTransaction({ hash: h }).catch(() => null);
    if (t && t.statusName !== 'UNINITIALIZED' && !/^0x0{40}$/.test(t.sender)) {
      if (net !== NET) { location.replace(`?net=${net}${ME ? '&me=' + ME : ''}#/tx/${h}`); return; }
      return pageGlTx(h, t);
    }
  }
  app().innerHTML = `<div class="card pad">No EVM transaction or GenLayer transaction (Clarke or Bradbury) found for <span class="mono">${esc(h)}</span>.</div>`;
}

// Replay a reverted call one block earlier to recover its custom error (e.g. Clarke's TooFewValidatorsForAdmission).
async function revertReason(tx) {
  const hex = (n) => '0x' + BigInt(n).toString(16);
  try {
    await rpc.request({ method: 'eth_call', params: [{ from: tx.from, to: tx.to, data: tx.input, value: hex(tx.value), gas: hex(tx.gas) }, hex(tx.blockNumber - 1n)] });
    return null;
  } catch (e) {
    let x = e, data;
    while (x) { if (typeof x.data === 'string' && x.data.startsWith('0x')) { data = x.data; break; } if (typeof x.data?.data === 'string') { data = x.data.data; break; } x = x.cause; }
    if (!data) return { text: e.details || e.shortMessage || 'reverted' };
    for (const abi of [MAIN_ABI, SDK.testnetClarke.stakingContract.abi]) {
      try { const d = V.decodeErrorResult({ abi, data }); return { name: d.errorName, args: (d.args || []).map(String), data }; } catch { /* next */ }
    }
    return { data };
  }
}
const ERROR_HINTS = { TooFewValidatorsForAdmission: (a) => `the deployment had ${a[0]} active validators; ${a[1]} are required to admit a transaction` };

async function pageEvmTx(tx) {
  const [rc, blk] = await Promise.all([rpc.getTransactionReceipt({ hash: tx.hash }).catch(() => null), rpc.getBlock({ blockNumber: tx.blockNumber }).catch(() => null)]);
  const d = decodeInput(tx.to, tx.input);
  const logs = rc ? decodeLogs(rc.logs) : [];
  const glIds = [...new Set(logs.map((x) => x.decoded?.args?.txId).filter(Boolean))];
  const fee = rc ? rc.gasUsed * (rc.effectiveGasPrice ?? 0n) : 0n;
  const dep = KNOWN[String(tx.to).toLowerCase()]?.net || (logs.find((x) => x.known?.net)?.known.net) || null;
  const why = rc && rc.status !== 'success' ? await revertReason(tx).catch(() => null) : null;
  app().innerHTML = `<div class="page-h"><h1>Transaction Details</h1><span class="mono">${esc(tx.hash)}</span></div>
  <div class="card"><h2>Overview</h2>${kv([
    ['Transaction hash', `<span class="mono">${esc(tx.hash)}</span>`],
    ['Status', rc ? (rc.status === 'success' ? '<span class="badge ok">Success</span>' : '<span class="badge bad">Failed</span>') : '<span class="badge pending">Pending</span>'],
    why && ['Revert reason', why.name ? `<span class="badge bad">${esc(why.name)}(${esc(why.args.join(', '))})</span>${ERROR_HINTS[why.name] ? ` <span class="muted">${esc(ERROR_HINTS[why.name](why.args))}</span>` : ''}` : `<span class="mono">${esc(why.text || why.data)}</span>`],
    ['Block', tx.blockNumber != null ? blockLink(Number(tx.blockNumber)) : 'pending'],
    ['Timestamp', blk ? when(blk.timestamp) : '—'],
    ['From', addrLink(tx.from, { full: true })],
    ['To', addrLink(tx.to, { full: true })],
    dep && ['GenLayer deployment', `<span class="pill">${esc(NETWORKS[dep].name)}</span>`],
    ['Method', d ? `<span class="pill">${esc(d.name)}</span>${d.contract ? `&nbsp;<span class="muted">on ${esc(d.contract)} ABI</span>` : ''}` : 'transfer'],
    glIds.length && ['GenLayer transaction(s)', glIds.map((id) => txLink(id, 66)).join('<br>')],
    ['Value', `${L.fmtGen(tx.value, 8)} GEN`],
    ['Transaction fee', rc ? `${L.fmtGen(fee, 10)} GEN` : '—'],
    ['Gas used / limit', rc ? `${fmt(Number(rc.gasUsed))} / ${fmt(Number(tx.gas))}` : fmt(Number(tx.gas))],
    ['Gas price', `${fmt(Number(rc?.effectiveGasPrice ?? tx.gasPrice ?? 0n) / 1e9, 4)} gwei`],
    ['Nonce', fmt(tx.nonce)],
    d?.args?.length && ['Decoded input', `<pre class="mono" style="white-space:pre-wrap;margin:0">${esc(big(d.args).slice(0, 3000))}</pre>`],
    ['Input data', `<details><summary class="muted">${fmt((tx.input.length - 2) / 2)} bytes</summary><div class="mono">${esc(tx.input.slice(0, 6000))}</div></details>`],
  ])}</div>
  <div class="card"><h2>Logs (${logs.length})</h2>${logs.length ? `<div class="tbl-wrap"><table><thead><tr><th>#</th><th>Address</th><th>Event</th><th>Args</th></tr></thead><tbody>
  ${logs.map((x, i) => `<tr><td>${i}</td><td>${addrLink(x.log.address)}</td><td>${esc(x.decoded?.eventName || x.log.topics[0]?.slice(0, 10))}</td><td class="mono small" style="word-break:break-all">${x.decoded ? linkIds(esc(big(x.decoded.args))) : esc(x.log.data.slice(0, 300))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No logs.</div>'}</div>`;
}
const linkIds = (s) => s.replace(/0x[0-9a-f]{64}/gi, (m) => `<a href="${href('/tx/' + m)}">${m}</a>`);

// ---- GenLayer transaction (consensus-aware) ----
async function pageGlTx(id, t) {
  const st = t.statusName;
  const li = L.lifecycleIndex(st);
  const side = !L.LIFECYCLE.includes(st);
  const steps = L.LIFECYCLE.map((s, i) => `<span class="step ${i < li ? 'done' : i === li ? (side ? 'side' : 'cur') : ''}">${i === li && side ? esc(st) : s}</span>`).join('');
  const strings = L.calldataStrings(t.txCalldata || t.txData);
  const rounds = Number(t.lastRound?.round ?? 0) + 1;
  app().innerHTML = `<div class="page-h"><h1>GenLayer Transaction</h1><span class="mono">${esc(id)}</span></div>
  <div class="card">
    <div class="tabs"><button data-t="ov" class="on">Overview</button><button data-t="cs">Consensus (${rounds} round${rounds === 1 ? '' : 's'})</button><button data-t="ev">Events, Appeals &amp; Fees</button></div>
    <div data-p="ov">${kv([
      ['GenLayer transaction ID', `<span class="mono">${esc(id)}</span>`],
      ['Deployment', `<span class="pill">${esc(N.name)}</span> ConsensusMain ${addrLink(N.contracts.ConsensusMain)}`],
      ['Status', `${badge(st)} <span class="muted">(${esc(t.lifecycle?.state || '')}${t.lifecycle?.outcome ? ' · ' + esc(t.lifecycle.outcome) : ''})</span><div class="steps">${steps}</div>`],
      ['Consensus result', `<span class="pill">${esc(t.resultName || L.resultName(t.result))}</span>`],
      ['Execution result', `<span class="pill">${esc(t.txExecutionResultName || '')}</span>`],
      ['Protocol lifecycle', '<span id="lcy" class="muted">loading…</span>'],
      ['Sender', addrLink(t.sender, { full: true })],
      ['Intelligent Contract (recipient)', addrLink(t.recipient, { full: true })],
      ['Activator', addrLink(t.activator, { full: true })],
      ['Last leader', addrLink(t.lastLeader, { full: true })],
      ['Created', when(t.createdTimestamp)],
      ['Last vote', when(t.lastVoteTimestamp)],
      ['Rounds', `${rounds} (appeal rounds: ${Math.max(0, rounds - 1)}) · initial validators ${fmt(t.numOfInitialValidators)} · rotations allowed ${fmt(t.initialRotations)}`],
      ['Validators consumed', fmt(t.consumedValidatorsCount)],
      ['Read-state blocks', `activation ${blockLink(Number(t.readStateBlockRange?.activationBlock))} · processing ${blockLink(Number(t.readStateBlockRange?.processingBlock))} · proposal ${blockLink(Number(t.readStateBlockRange?.proposalBlock))}`],
      ['Queue', `type ${esc(t.queueType)} · position ${esc(t.queuePosition)} · slot ${esc(t.txSlot)}`],
      ['Messages emitted', fmt((t.messages || []).length)],
      ['Execution hash', `<span class="mono">${esc(t.txExecutionHash)}</span>`],
      ['Calldata (readable parts)', strings.length ? strings.map((s) => `<span class="pill">${esc(s)}</span>`).join(' ') : '<span class="muted">—</span>'],
      ['Calldata (raw)', `<details><summary class="muted">${fmt(((t.txCalldata || '0x').length - 2) / 2)} bytes</summary><div class="mono">${esc((t.txCalldata || '').slice(0, 6000))}</div></details>`],
    ])}</div>
    <div data-p="cs" class="hidden"><div class="empty">Loading rounds…</div></div>
    <div data-p="ev" class="hidden"><div class="empty">Loading events…</div></div>
  </div>`;
  document.querySelectorAll('.tabs button').forEach((b) => { b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('[data-p]').forEach((p) => p.classList.toggle('hidden', p.dataset.p !== b.dataset.t));
  }; });
  if (location.hash.endsWith('?consensus')) $('[data-t="cs"]').click();

  gl(NET).advanced?.getTransactionLifecycle({ hash: id }).then((lc) => {
    $('#lcy').outerHTML = `stored <b>${esc(lc.storedStatus)}</b> · projected <b>${esc(lc.projectedStatus)}</b> · next action <span class="pill">${esc(lc.resolutionAction)}</span> · source ${esc(lc.resolutionSource)}${lc.decisionActive ? ` · decision #${esc(lc.decisionId)}` : ''}`;
  }).catch(() => { const e = $('#lcy'); if (e) e.textContent = 'not available for this transaction'; });

  renderRounds(id, t).catch((e) => { $('[data-p="cs"]').innerHTML = `<div class="empty">Could not read rounds: ${esc(e.shortMessage || e.message)}</div>`; });
  renderEvents(id, t).catch((e) => { $('[data-p="ev"]').innerHTML = `<div class="empty">Could not read events: ${esc(e.shortMessage || e.message)}</div>`; });
}

async function renderRounds(id, t) {
  const RS = { address: N.contracts.RoundsStorage, abi: RS_ABI };
  const last = Number(t.lastRound?.round ?? 0);
  const out = [];
  for (let r = 0; r <= last; r++) {
    const R = BigInt(r);
    const [page, votes, hashes, result, leaderIdx, bond, rot, vc, vr] = await Promise.all([
      rpc.readContract({ address: N.contracts.ConsensusDataBigRounds, abi: BR_ABI, functionName: 'getRoundValidatorsPaged', args: [id, R, 0n, 64n] }), // page size max 64 (genlayer-js TRANSACTION_PAGE_SIZE)
      rpc.readContract({ ...RS, functionName: 'getValidatorVotes', args: [id, R] }),
      rpc.readContract({ ...RS, functionName: 'getValidatorResultHash', args: [id, R] }),
      rpc.readContract({ ...RS, functionName: 'getResult', args: [id, R] }),
      rpc.readContract({ ...RS, functionName: 'getLeaderIndex', args: [id, R] }),
      rpc.readContract({ ...RS, functionName: 'getAppealBond', args: [id, R] }),
      rpc.readContract({ ...RS, functionName: 'getRotationsLeft', args: [id, R] }),
      rpc.readContract({ ...RS, functionName: 'getVotesCommitted', args: [id, R] }),
      rpc.readContract({ ...RS, functionName: 'getVotesRevealed', args: [id, R] }),
    ]);
    out.push({ r, validators: page[0], votes: [...votes].map(Number), hashes: [...hashes], result: Number(result), leaderIdx: Number(leaderIdx), bond, rot, vc, vr });
  }
  const groupLetter = (hashes) => { const m = new Map(); return (h) => { if (!h || /^0x0+$/.test(h)) return ''; if (!m.has(h)) m.set(h, String.fromCharCode(65 + m.size)); return m.get(h); }; };
  $('[data-p="cs"]').innerHTML = out.map((o) => {
    const g = groupLetter(o.hashes);
    return `<div class="card-h">Round ${o.r}${o.r > 0 ? ' <span class="badge appeal">appeal round</span>' : ''} <span><span class="pill">${esc(L.resultName(o.result))}</span></span></div>
    ${kv([['Votes committed / revealed', `${fmt(Number(o.vc))} / ${fmt(Number(o.vr))} of ${o.validators.length}`], ['Leader', addrLink(o.validators[o.leaderIdx], { full: true })], ['Appeal bond', `${L.fmtGen(o.bond, 8)} GEN`], ['Rotations left', fmt(Number(o.rot))],
      ['Vote map', `<span class="votes">${o.votes.map((v) => `<span class="v${v}" title="${esc(L.voteName(v))}"></span>`).join('')}</span> <span class="muted small">green = return · red = error/disagree · amber = timeout · grey = not voted</span>`]])}
    <div class="tbl-wrap"><table><thead><tr><th>#</th><th>Validator</th><th>Role</th><th>Vote</th><th>Result hash group</th><th>Result hash</th></tr></thead><tbody>
    ${o.validators.map((v, i) => `<tr${ME && v.toLowerCase() === ME ? ' class="me"' : ''}><td>${i}</td><td>${addrLink(v)}</td><td>${i === o.leaderIdx ? '<span class="badge ok">Leader</span>' : 'Validator'}</td><td><span class="pill">${esc(L.voteName(o.votes[i] ?? 0))}</span></td><td>${g(o.hashes[i]) ? `<span class="hashgrp">${g(o.hashes[i])}</span>` : '—'}</td><td class="mono small">${esc(L.short(o.hashes[i] || '', 12))}</td></tr>`).join('')}
    </tbody></table></div>`;
  }).join('') + `<div class="note">Validators in the same <b>result hash group</b> computed the same output. GenLayer accepts when a majority of the round agrees with the leader (Optimistic Democracy); a disagreeing or undetermined round can be appealed, which adds a larger round.</div>`;
}

// Raw eth_getLogs so the indexed txId topic filter is applied on the node (viem getLogs only filters via an event ABI).
async function getTxLogs(id, fromBlock) {
  const latest = await rpc.getBlockNumber();
  const hex = (n) => '0x' + n.toString(16);
  const req = (from, to) => rpc.request({ method: 'eth_getLogs', params: [{ address: N.contracts.ConsensusMain, topics: [null, id], fromBlock: hex(from), toBlock: hex(to) }] });
  const fix = (logs) => logs.map((l) => ({ ...l, blockNumber: BigInt(l.blockNumber), logIndex: Number(l.logIndex), transactionIndex: Number(l.transactionIndex) }));
  try { return fix(await req(fromBlock, latest)); } catch { /* range too wide for the node; chunk it */ }
  const out = [];
  for (let s = fromBlock; s <= latest; s += 2000n) {
    out.push(...(await req(s, s + 1999n > latest ? latest : s + 1999n)));
    if (s - fromBlock > 60000n) break;
  }
  return fix(out);
}

async function renderEvents(id, t) {
  const from = BigInt(Math.max(0, Number(t.readStateBlockRange?.activationBlock || 0) - 300));
  const raw = await getTxLogs(id, from);
  const dec = V.parseEventLogs({ abi: MAIN_ABI, logs: raw, strict: false }).sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex);
  const dist = dec.filter((d) => d.eventName === 'UnifiedFeesDistributed').map((d) => d.args);
  const appeal = dec.find((d) => d.eventName === 'AppealStarted');
  const fees = L.feeRows(dist, { leader: t.lastLeader, validators: t.consumedValidators || [], sender: t.sender, appellant: appeal?.args?.appellant || dec.find((d) => d.eventName === 'AppealBondReturned')?.args?.appealer });
  const refunds = dec.filter((d) => d.eventName === 'FeesRefunded');
  const est = dec.find((d) => d.eventName === 'ReceiptFeeEstimated');
  const appeals = dec.filter((d) => /Appeal|Tribunal/.test(d.eventName));
  const total = fees.reduce((s, f) => s + BigInt(f.amount), 0n);
  const brief = (d) => {
    const a = d.args || {};
    const parts = [];
    for (const k of ['leader', 'newLeader', 'validator', 'appellant', 'appealer', 'recipient', 'activator', 'sender']) if (a[k]) parts.push(`${k}: ${addrLink(a[k])}`);
    if (a.voteType != null) parts.push(`vote: <span class="pill">${esc(L.voteName(a.voteType))}</span>`);
    if (a.newStatus != null) parts.push(`→ ${badge(a.newStatus)}`);
    for (const k of ['amount', 'bond', 'receiptFee']) if (a[k] != null) parts.push(`${k}: ${L.fmtGen(a[k], 8)} GEN`);
    if (a.validators) parts.push(`${a.validators.length} validators selected`);
    if (a.recipients) parts.push(`${a.recipients.length} recipients`);
    return parts.join(' · ');
  };
  $('[data-p="ev"]').innerHTML = `
    <div class="card-h">Appeals</div>${appeals.length ? `<div class="tbl-wrap"><table><thead><tr><th>Event</th><th>Details</th><th>Block</th></tr></thead><tbody>${appeals.map((d) => `<tr><td>${esc(d.eventName)}</td><td>${brief(d)}</td><td>${blockLink(Number(d.blockNumber))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No appeal on this transaction.</div>'}
    <div class="card-h">Fee distribution <span class="muted small">${fees.length ? `${L.fmtGen(total, 8)} GEN to ${fees.length} recipients` : ''}</span></div>
    ${est ? kv([['Receipt fee estimate', `${L.fmtGen(est.args.receiptFee, 10)} GEN · gas ${fmt(Number(est.args.estimatedGas))} @ ${fmt(Number(est.args.gasPrice))} wei · ${fmt(Number(est.args.receiptBytes))} receipt bytes`], refunds.length && ['Refunded to sender', refunds.map((r) => `${L.fmtGen(r.args.amount, 8)} GEN → ${addrLink(r.args.sender)}`).join('<br>')]]) : ''}
    ${fees.length ? `<div class="tbl-wrap"><table><thead><tr><th>Recipient</th><th>Role</th><th class="num">Amount (GEN)</th><th class="num">Share</th></tr></thead><tbody>${fees.map((f) => `<tr><td>${addrLink(f.address)}</td><td>${esc(f.role)}</td><td class="num">${L.fmtGen(f.amount, 10)}</td><td class="num">${total > 0n ? fmt(Number((BigInt(f.amount) * 10000n) / total) / 100, 2) : 0}%</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No fee distribution yet (fees are distributed at finalization).</div>'}
    <div class="card-h">Event timeline (${dec.length})</div>
    ${dec.length ? `<div class="tbl-wrap"><table><thead><tr><th>Block</th><th>Event</th><th>Details</th><th>EVM txn</th></tr></thead><tbody>${dec.map((d) => `<tr><td>${blockLink(Number(d.blockNumber))}</td><td>${esc(d.eventName)}</td><td>${brief(d)}</td><td>${txLink(d.transactionHash, 10)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No events found in the scanned range.</div>'}`;
}

async function pageAddress(a) {
  await ensureSnapshots();
  const addr = V.getAddress(a);
  const lc = addr.toLowerCase();
  app().innerHTML = `<div class="card pad">Loading <span class="mono">${esc(addr)}</span>…</div>`;
  const S = { address: N.contracts.Staking, abi: STAKING_ABI };
  const [bal, nonce, code, isVal] = await Promise.all([
    rpc.getBalance({ address: addr }), rpc.getTransactionCount({ address: addr }), rpc.getCode({ address: addr }).catch(() => '0x'),
    rpc.readContract({ ...S, functionName: 'isValidator', args: [addr] }).catch(() => false),
  ]);
  const snap = validatorsSnap.byAddr.get(lc);
  const asOp = validatorsSnap.byOperator.get(lc);
  const isContract = code && code !== '0x';
  const glMine = glIndex.txs.filter((t) => [t.recipient, t.activator, t.leader].some((x) => String(x || '').toLowerCase() === lc));
  const isIC = glIndex.txs.some((t) => String(t.recipient || '').toLowerCase() === lc);
  let valBlock = '';
  if (isVal || snap) {
    const [view, banned, ident, op, owner] = await Promise.all([
      rpc.readContract({ ...S, functionName: 'validatorView', args: [addr] }),
      rpc.readContract({ ...S, functionName: 'isValidatorBanned', args: [addr] }).catch(() => false),
      rpc.readContract({ address: addr, abi: WALLET_ABI, functionName: 'getIdentity' }).catch(() => null),
      rpc.readContract({ address: addr, abi: WALLET_ABI, functionName: 'operator' }).catch(() => null),
      rpc.readContract({ address: addr, abi: WALLET_ABI, functionName: 'owner' }).catch(() => null),
    ]);
    const self = view.vStake + view.vDeposit - view.vWithdrawal;
    const ep = await liveEpoch().catch(() => ({ epoch: validatorsSnap.epoch?.current ?? 0 }));
    const status = L.validatorStatus({ banned, quarantined: snap?.quarantined, ePrimed: view.ePrimed, self: Number(V.formatEther(self)), epoch: ep.epoch });
    valBlock = `<div class="card"><h2>Validator (${esc(N.name)}) <a class="small" href="${SEAT_TRACKER}?me=${lc}">Seat economics in the Clarke Seat Tracker →</a></h2>${kv([
      ['Moniker', esc(ident?.moniker || '—')],
      ['Status', `<span class="badge ${/Banned|Quarantined/.test(status) ? 'bad' : /Primed/.test(status) ? 'ok' : 'pending'}">${esc(status)}</span>`],
      ['Operator', op ? addrLink(op, { full: true }) : '—'],
      ['Owner', owner ? addrLink(owner, { full: true }) : '—'],
      ['Self stake', `${L.fmtGen(self)} GEN <span class="muted">(active ${L.fmtGen(view.vStake)} + pending deposit ${L.fmtGen(view.vDeposit)} − pending withdrawal ${L.fmtGen(view.vWithdrawal)})</span>`],
      ['Delegated stake', `${L.fmtGen(view.dStake)} GEN`],
      ['Primed at epoch', `${fmt(Number(view.ePrimed))} <span class="muted">(current epoch ${fmt(ep.epoch)})</span>`],
      ['Banned', banned ? '<span class="badge bad">yes</span>' : 'no'],
      ['Unclaimed rewards', view.hasUnclaimedRewards ? 'yes' : 'no'],
      ident?.website && ['Website', esc(ident.website)],
      ident?.twitter && ['X / Twitter', esc(ident.twitter)],
    ])}</div>`;
  }
  const label = nameOf(lc);
  app().innerHTML = `<div class="page-h"><h1>${isVal || snap ? 'Validator' : isContract ? (isIC ? 'Intelligent Contract' : 'Contract') : 'Address'}</h1><span class="mono">${esc(addr)}</span>${label ? `<span class="pill">${esc(label)}</span>` : ''}</div>
  <div class="card"><h2>Overview</h2>${kv([
    ['Balance', `${L.fmtGen(bal, 8)} GEN`],
    ['Transactions sent (nonce)', fmt(nonce)],
    ['Type', isContract ? `Contract (${fmt((code.length - 2) / 2)} bytes)${isIC ? ' · GenLayer Intelligent Contract' : ''}` : 'Externally owned account'],
    asOp && ['Operator of validator', addrLink(asOp.address, { full: true })],
  ])}</div>${valBlock}
  <div class="card"><h2>GenLayer transactions involving this address <span class="muted small">${esc(N.name)} · from the index</span></h2><div id="am"></div></div>`;
  renderGlList($('#am'), glMine.slice(0, 50), false);
  if (!glMine.length) $('#am').innerHTML = '<div class="empty">None in the indexed range (as Intelligent Contract, activator or leader).</div>';
}

async function pageValidators() {
  await ensureSnapshots();
  const s = validatorsSnap;
  const t = s.totals || {};
  app().innerHTML = `<div class="page-h"><h1>Validators</h1><span class="muted">${esc(N.name)} · snapshot ${esc(ago(s.generatedAt))} (block ${fmt(s.block)}) · for seat economics see the <a href="${SEAT_TRACKER}">Clarke Seat Tracker</a></span></div>
  <div class="card"><div class="stats">
    <div class="stat"><div class="l">Validators joined</div><div class="v">${fmt(t.validators)}</div><div class="s">${fmt(t.banned)} banned · ${fmt(t.quarantined)} quarantined</div></div>
    <div class="stat"><div class="l">Active set (this epoch)</div><div class="v" id="vAct">${fmt(s.epoch?.activeValidators)}</div><div class="s">epoch <span id="vEp">${fmt(s.epoch?.current)}</span></div></div>
    <div class="stat"><div class="l">Total stake</div><div class="v">${fmt(t.totalStake)} GEN</div><div class="s">self ${fmt(t.selfStake)} · delegated ${fmt(t.delegated)}</div></div>
    <div class="stat"><div class="l">Min. validator stake</div><div class="v">${fmt(s.params?.validatorMinStake)} GEN</div><div class="s">per seat</div></div>
  </div></div>
  <div class="card"><div class="toolbar"><input id="vf" placeholder="Filter by moniker or address" size="34"> <select id="vs"><option value="">All statuses</option><option>Primed</option><option>Pending</option><option>Banned</option><option>Quarantined</option><option>No stake</option></select> <span class="muted small" id="vc"></span></div><div id="vt"></div></div>`;
  const draw = () => {
    const f = $('#vf').value.trim().toLowerCase(), st = $('#vs').value;
    const rows = s.validators.filter((v) => (!f || v.moniker.toLowerCase().includes(f) || v.address.includes(f) || (v.operator || '').includes(f)) && (!st || v.status.startsWith(st)));
    $('#vc').textContent = `${rows.length} shown`;
    $('#vt').innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>#</th><th>Moniker</th><th>Validator</th><th>Operator</th><th class="num">Self stake</th><th class="num">Delegated</th><th class="num">Total (GEN)</th><th>Status</th><th class="num">Primed epoch</th></tr></thead><tbody>
    ${rows.map((v, i) => `<tr${ME && (v.address === ME || v.operator === ME) ? ' class="me"' : ''}><td>${i + 1}</td><td>${esc(v.moniker || '—')}</td><td><a class="mono" href="${href('/address/' + v.address)}">${esc(L.short(v.address, 10))}</a></td><td class="mono">${v.operator ? `<a href="${href('/address/' + v.operator)}">${esc(L.short(v.operator, 8))}</a>` : '—'}</td><td class="num">${fmt(v.self, 2)}</td><td class="num">${fmt(v.delegated, 2)}</td><td class="num">${fmt(v.total, 2)}</td><td><span class="badge ${v.banned || v.quarantined ? 'bad' : v.status === 'Primed' ? 'ok' : v.self > 0 ? 'pending' : 'muted'}">${esc(v.status)}</span></td><td class="num">${fmt(v.ePrimed)}</td></tr>`).join('')}
    </tbody></table></div>`;
  };
  $('#vf').oninput = draw; $('#vs').onchange = draw; draw();
  liveEpoch().then((e) => { $('#vAct').textContent = fmt(e.active); $('#vEp').textContent = fmt(e.epoch); }).catch(() => {});
}

// ---------- search & router ----------
async function search(raw) {
  await ensureSnapshots();
  const c = L.classifySearch(raw);
  if (c.kind === 'block') location.hash = `/block/${c.value}`;
  else if (c.kind === 'address') location.hash = `/address/${c.value}`;
  else if (c.kind === 'hash') location.hash = `/tx/${c.value}`;
  else if (c.kind === 'text') {
    const v = validatorsSnap.validators.find((x) => x.moniker.toLowerCase() === c.value.toLowerCase()) || validatorsSnap.validators.find((x) => x.moniker.toLowerCase().includes(c.value.toLowerCase()));
    if (v) location.hash = `/address/${v.address}`;
    else app().innerHTML = `<div class="card pad">Nothing matched “${esc(c.value)}”. Try an address, a block number, a transaction hash or a GenLayer tx ID.</div>`;
  }
}

async function route() {
  clearTimers();
  const h = location.hash.replace(/^#/, '').replace(/\?.*$/, '') || '/';
  const [, r, arg] = h.split('/');
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.r === (r || 'home')));
  window.scrollTo(0, 0);
  try {
    if (!r) await pageHome();
    else if (r === 'blocks') await pageBlocks();
    else if (r === 'txs') await pageTxs();
    else if (r === 'gl') await pageGl();
    else if (r === 'validators') await pageValidators();
    else if (r === 'block' && /^\d+$/.test(arg)) await pageBlock(arg);
    else if (r === 'tx' && /^0x[0-9a-fA-F]{64}$/.test(arg)) await pageHash(arg.toLowerCase());
    else if (r === 'address' && V.isAddress(arg)) await pageAddress(arg);
    else app().innerHTML = '<div class="card pad">Page not found.</div>';
  } catch (e) {
    console.error(e);
    app().innerHTML = `<div class="card pad">Could not load this page: ${esc(e.shortMessage || e.message)}. ${/429|rate/i.test(String(e.details || e.message)) ? 'The public RPC is rate-limiting; it will work again in a few seconds.' : ''} <a href="javascript:location.reload()">Retry</a></div>`;
  }
}

$('#net').value = NET;
$('#net').onchange = (e) => { location.href = `?net=${e.target.value}${ME ? '&me=' + ME : ''}${location.hash || '#/'}`; };
$('#heroTitle').textContent = `The GenLayer ${N.name} Explorer`;
document.title = `GenLayer ${N.name.replace('Testnet ', '')} Explorer`;
$('#search').onsubmit = (e) => { e.preventDefault(); search($('#q').value); };
document.querySelectorAll('#nav a').forEach((a) => { a.href = `${q()}${a.getAttribute('href')}`; });
window.addEventListener('hashchange', route);
route();
