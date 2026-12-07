// Pure helpers (no DOM, no network). Shared by the browser app, the cron indexer and the tests.

export const STATUS = ['UNINITIALIZED', 'PENDING', 'PROPOSING', 'COMMITTING', 'REVEALING', 'ACCEPTED', 'UNDETERMINED',
  'FINALIZED', 'CANCELED', 'APPEAL_REVEALING', 'APPEAL_COMMITTING', 'VALIDATORS_TIMEOUT', 'LEADER_TIMEOUT', 'LEADER_REVEALING'];
export const RESULT = ['IDLE', 'MAJORITY_AGREE', 'MAJORITY_DISAGREE', 'MAJORITY_TIMEOUT', 'DETERMINISTIC_VIOLATION', 'NO_MAJORITY'];
export const VOTE = ['NOT_VOTED', 'FINISHED_WITH_RETURN', 'FINISHED_WITH_ERROR', 'TIMEOUT', 'NONDET_DISAGREE', 'DETERMINISTIC_VIOLATION'];

// The happy path a GenLayer transaction walks through (Optimistic Democracy).
export const LIFECYCLE = ['PENDING', 'PROPOSING', 'COMMITTING', 'REVEALING', 'ACCEPTED', 'FINALIZED'];

export const statusName = (code) => (typeof code === 'string' ? code : STATUS[Number(code)] ?? `STATUS_${code}`);
export const resultName = (code) => RESULT[Number(code)] ?? `RESULT_${code}`;
export const voteName = (code) => VOTE[Number(code)] ?? `VOTE_${code}`;

/** Index of a status on the happy-path stepper; side states map to where they sit. */
export function lifecycleIndex(status) {
  const s = statusName(status);
  const map = {
    UNINITIALIZED: -1, PENDING: 0, PROPOSING: 1, LEADER_TIMEOUT: 1, COMMITTING: 2, APPEAL_COMMITTING: 2,
    VALIDATORS_TIMEOUT: 2, REVEALING: 3, LEADER_REVEALING: 3, APPEAL_REVEALING: 3, ACCEPTED: 4, UNDETERMINED: 4,
    FINALIZED: 5, CANCELED: 5,
  };
  return map[s] ?? -1;
}

/** Badge colour family for a status name. */
export function statusTone(status) {
  const s = statusName(status);
  if (s === 'FINALIZED' || s === 'ACCEPTED') return 'ok';
  if (s === 'UNDETERMINED' || s.endsWith('TIMEOUT') || s === 'CANCELED') return 'bad';
  if (s.startsWith('APPEAL')) return 'appeal';
  if (s === 'UNINITIALIZED') return 'muted';
  return 'pending';
}

// Consensus-main event -> status the transaction is in after that event.
const EVENT_STATUS = {
  CreatedTransaction: 'PENDING', NewTransaction: 'PENDING', TransactionActivated: 'PROPOSING',
  TransactionLeaderRotated: 'PROPOSING', TransactionLeaderReplaced: 'PROPOSING', TransactionReceiptProposed: 'COMMITTING',
  VoteCommitted: 'COMMITTING', TransactionLeaderRevealed: 'REVEALING', VoteRevealed: 'REVEALING',
  TransactionAccepted: 'ACCEPTED', TransactionUndetermined: 'UNDETERMINED', AppealStarted: 'APPEAL_COMMITTING',
  TribunalAppealVoteCommitted: 'APPEAL_COMMITTING', TribunalAppealVoteRevealed: 'APPEAL_REVEALING',
  TransactionLeaderTimeout: 'LEADER_TIMEOUT', TransactionCancelled: 'CANCELED', TransactionFinalized: 'FINALIZED',
};
const TERMINAL = new Set(['FINALIZED', 'CANCELED']);
const SIDE = new Set(['UNDETERMINED', 'LEADER_TIMEOUT', 'VALIDATORS_TIMEOUT']);
/** Events can land in the same block out of lifecycle order (a late VoteRevealed after TransactionAccepted); never step backwards except into an appeal or a side state. */
function canMove(cur, next) {
  if (TERMINAL.has(cur)) return TERMINAL.has(next);
  if (next.startsWith('APPEAL') || SIDE.has(next) || TERMINAL.has(next)) return true;
  if (cur.startsWith('APPEAL') || SIDE.has(cur)) return true; // a new round restarts the walk
  return lifecycleIndex(next) >= lifecycleIndex(cur);
}

/**
 * Fold decoded consensus-main logs into one summary per GenLayer txId.
 * logs: [{ eventName, args, blockNumber, transactionHash, logIndex }] in any order.
 */
export function summarizeEvents(logs, prev = {}) {
  const out = { ...prev };
  const sorted = [...logs].sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || Number(a.logIndex ?? 0) - Number(b.logIndex ?? 0));
  for (const l of sorted) {
    const ids = l.args?.txIds ? l.args.txIds : l.args?.txId ? [l.args.txId] : [];
    for (const raw of ids) {
      const id = String(raw).toLowerCase();
      const t = out[id] ? { ...out[id] } : { txId: id, firstBlock: Number(l.blockNumber), status: 'PENDING', appeals: 0, rotations: 0, recomputations: 0, votesRevealed: 0, feesDistributed: '0', refunded: '0', events: 0 };
      t.lastBlock = Math.max(t.lastBlock ?? 0, Number(l.blockNumber));
      t.firstBlock = Math.min(t.firstBlock, Number(l.blockNumber));
      t.events = (t.events || 0) + 1;
      const a = l.args || {};
      switch (l.eventName) {
        case 'NewTransaction': t.recipient = a.recipient; t.activator = a.activator; t.createdTx = l.transactionHash; break;
        case 'TransactionActivated': t.leader = a.leader; break;
        case 'TransactionLeaderRotated': t.leader = a.newLeader; t.rotations++; break;
        case 'TransactionLeaderReplaced': t.leader = a.newLeader; break;
        case 'VoteRevealed': t.votesRevealed++; break;
        case 'AppealStarted': t.appeals++; t.appellant = a.appellant; break;
        case 'TransactionNeedsRecomputation': t.recomputations++; break;
        case 'UnifiedFeesDistributed': t.feesDistributed = (BigInt(t.feesDistributed) + (a.amounts || []).reduce((s, x) => s + BigInt(x), 0n)).toString(); break;
        case 'FeesRefunded': t.refunded = (BigInt(t.refunded) + BigInt(a.amount ?? 0)).toString(); break;
        default: break;
      }
      const next = EVENT_STATUS[l.eventName];
      if (next && canMove(t.status, next)) t.status = next;
      if (l.eventName === 'TransactionUndetermined') t.undetermined = true;
      out[id] = t;
    }
  }
  return out;
}

/** Newest first, capped. */
export function latestTxs(summaries, limit = 50) {
  return Object.values(summaries).sort((a, b) => b.lastBlock - a.lastBlock || b.firstBlock - a.firstBlock).slice(0, limit);
}

/** What the search box was given. */
export function classifySearch(q) {
  const s = String(q || '').trim();
  if (/^\d+$/.test(s)) return { kind: 'block', value: s };
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return { kind: 'address', value: s };
  if (/^0x[0-9a-fA-F]{64}$/.test(s)) return { kind: 'hash', value: s.toLowerCase() };
  if (s.length >= 2) return { kind: 'text', value: s };
  return { kind: 'empty', value: '' };
}

/** wei (bigint|string|number) -> GEN string, trimmed. */
export function fmtGen(wei, maxDecimals = 4) {
  let v = BigInt(wei ?? 0);
  const neg = v < 0n; if (neg) v = -v;
  const whole = v / 10n ** 18n;
  const frac = (v % 10n ** 18n).toString().padStart(18, '0').slice(0, maxDecimals).replace(/0+$/, '');
  const w = whole.toLocaleString('en-US');
  if (whole === 0n && !frac && v > 0n) return `${neg ? '-' : ''}<0.${'0'.repeat(maxDecimals - 1)}1`;
  return `${neg ? '-' : ''}${w}${frac ? '.' + frac : ''}`;
}

export function timeAgo(ts, nowS) {
  const d = Math.max(0, Math.round(Number(nowS) - Number(ts)));
  if (d < 60) return `${d} sec ago`;
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} hr ${Math.floor((d % 3600) / 60)} min ago`;
  return `${Math.floor(d / 86400)} days ago`;
}

export const ARBOS = '0x00000000000000000000000000000000000a4b05';
export const isSystemTx = (tx) => String(tx?.to || '').toLowerCase() === ARBOS;

/** User transactions per minute across a set of blocks ({timestamp, transactions[]}). */
export function txPerMinute(blocks) {
  if (!blocks || blocks.length < 2) return 0;
  const ts = blocks.map((b) => Number(b.timestamp));
  const span = Math.max(...ts) - Math.min(...ts);
  const n = blocks.reduce((s, b) => s + (b.transactions || []).filter((t) => typeof t === 'string' || !isSystemTx(t)).length, 0);
  return span > 0 ? (n / span) * 60 : 0;
}

export function formatCountdown(s) {
  s = Math.max(0, Math.floor(s));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${d ? d + 'd ' : ''}${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(sec).padStart(2, '0')}s`;
}

/** Earliest unix time the next epoch can start. */
export function nextEpochAt(epoch, epochStart, zeroMinDuration, minDuration) {
  return Number(epochStart) + Number(Number(epoch) === 0 ? zeroMinDuration : minDuration);
}

/**
 * Validator status from validatorView + ban/quarantine lists.
 * ePrimed: epoch the stake becomes active; eBanned: non-zero when banned.
 */
export function validatorStatus({ banned, quarantined, ePrimed, self, epoch }) {
  if (banned) return 'Banned';
  if (quarantined) return 'Quarantined';
  if (!(self > 0)) return 'No stake';
  if (Number(epoch) === 0) return 'Pending (network in epoch 0)';
  if (Number(ePrimed) <= Number(epoch)) return 'Primed';
  return 'Pending (primes at epoch ' + Number(ePrimed) + ')';
}

/** Printable runs in GenLayer calldata (method names, string args) to make raw bytes readable. */
export function calldataStrings(hex, min = 3) {
  const h = String(hex || '').replace(/^0x/, '');
  const runs = []; let cur = '';
  for (let i = 0; i + 1 < h.length; i += 2) {
    const c = parseInt(h.slice(i, i + 2), 16);
    if (c >= 32 && c < 127) cur += String.fromCharCode(c);
    else { if (cur.length >= min) runs.push(cur); cur = ''; }
  }
  if (cur.length >= min) runs.push(cur);
  return runs;
}

/** Label each fee recipient by consensus role. */
export function feeRows(distributions, { leader, validators = [], sender, appellant } = {}) {
  const lc = (x) => String(x || '').toLowerCase();
  const vals = new Set(validators.map(lc));
  const agg = new Map();
  for (const d of distributions) {
    (d.recipients || []).forEach((r, i) => {
      const k = lc(r); agg.set(k, (agg.get(k) || 0n) + BigInt(d.amounts[i] ?? 0));
    });
  }
  return [...agg.entries()].map(([addr, amount]) => ({
    address: addr,
    amount: amount.toString(),
    role: addr === lc(leader) ? 'Leader' : addr === lc(appellant) ? 'Appellant' : addr === lc(sender) ? 'Sender (refund)' : vals.has(addr) ? 'Validator' : 'Other',
  })).sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : BigInt(b.amount) < BigInt(a.amount) ? -1 : 0));
}

/** Merge an older index with fresh summaries; fresh wins; keep newest `cap`. */
export function mergeIndex(oldList = [], fresh = {}, cap = 500) {
  const m = new Map(oldList.map((t) => [t.txId, t]));
  for (const t of Object.values(fresh)) m.set(t.txId, { ...(m.get(t.txId) || {}), ...t, firstBlock: Math.min(t.firstBlock, m.get(t.txId)?.firstBlock ?? t.firstBlock) });
  return [...m.values()].sort((a, b) => b.lastBlock - a.lastBlock).slice(0, cap);
}

export const short = (a, n = 6) => (a ? `${String(a).slice(0, n)}…${String(a).slice(-4)}` : '');
