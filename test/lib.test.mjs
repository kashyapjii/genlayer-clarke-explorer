import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../site/js/lib.js';

const ID = '0x' + 'ab'.repeat(32);
const ev = (eventName, args, blockNumber, logIndex = 0) => ({ eventName, args: { txId: ID, ...args }, blockNumber: BigInt(blockNumber), logIndex, transactionHash: '0x' + '01'.repeat(32) });

test('status names and tones', () => {
  assert.equal(L.statusName(5), 'ACCEPTED');
  assert.equal(L.statusName(13), 'LEADER_REVEALING');
  assert.equal(L.statusTone('FINALIZED'), 'ok');
  assert.equal(L.statusTone('UNDETERMINED'), 'bad');
  assert.equal(L.statusTone('APPEAL_COMMITTING'), 'appeal');
  assert.equal(L.statusTone('COMMITTING'), 'pending');
  assert.equal(L.resultName(1), 'MAJORITY_AGREE');
  assert.equal(L.voteName(4), 'NONDET_DISAGREE');
});

test('lifecycle stepper positions', () => {
  assert.equal(L.lifecycleIndex('PENDING'), 0);
  assert.equal(L.lifecycleIndex('LEADER_REVEALING'), 3);
  assert.equal(L.lifecycleIndex('ACCEPTED'), 4);
  assert.equal(L.lifecycleIndex('FINALIZED'), 5);
  assert.equal(L.lifecycleIndex('UNDETERMINED'), 4);
});

test('summarizeEvents folds a full happy path', () => {
  const logs = [
    ev('TransactionFinalized', {}, 110, 0),
    ev('NewTransaction', { recipient: '0xC0', activator: '0xA1' }, 100, 1),
    ev('TransactionActivated', { leader: '0xL1' }, 101),
    ev('TransactionReceiptProposed', { validators: ['0x1', '0x2'] }, 102),
    ev('VoteRevealed', { validator: '0x1', voteType: 1 }, 103, 0),
    ev('VoteRevealed', { validator: '0x2', voteType: 1 }, 103, 1),
    ev('TransactionAccepted', {}, 104),
    ev('UnifiedFeesDistributed', { recipients: ['0x1', '0x2'], amounts: [3n, 7n] }, 110, 1),
    ev('FeesRefunded', { sender: '0xS', amount: 5n }, 110, 2),
  ];
  const s = L.summarizeEvents(logs)[ID];
  assert.equal(s.status, 'FINALIZED');
  assert.equal(s.recipient, '0xC0');
  assert.equal(s.leader, '0xL1');
  assert.equal(s.votesRevealed, 2);
  assert.equal(s.feesDistributed, '10');
  assert.equal(s.refunded, '5');
  assert.equal(s.firstBlock, 100);
  assert.equal(s.lastBlock, 110);
});

test('summarizeEvents tracks appeals, rotations and undetermined', () => {
  const s = L.summarizeEvents([
    ev('NewTransaction', { recipient: '0xC', activator: '0xA' }, 1),
    ev('TransactionLeaderRotated', { newLeader: '0xL2' }, 2),
    ev('TransactionUndetermined', {}, 3),
    ev('AppealStarted', { appellant: '0xP', bond: 9n, validators: [] }, 4),
  ])[ID];
  assert.equal(s.status, 'APPEAL_COMMITTING');
  assert.equal(s.rotations, 1);
  assert.equal(s.appeals, 1);
  assert.equal(s.undetermined, true);
  assert.equal(s.leader, '0xL2');
});

test('summarizeEvents continues from a previous summary and never leaves a terminal state', () => {
  const first = L.summarizeEvents([ev('NewTransaction', {}, 1), ev('TransactionFinalized', {}, 5)]);
  const next = L.summarizeEvents([ev('VoteRevealed', {}, 6)], first)[ID];
  assert.equal(next.status, 'FINALIZED');
  assert.equal(next.lastBlock, 6);
});

test('TransactionNeedsRecomputation fans out to every id', () => {
  const other = '0x' + 'cd'.repeat(32);
  const s = L.summarizeEvents([{ eventName: 'TransactionNeedsRecomputation', args: { txIds: [ID, other] }, blockNumber: 9n, logIndex: 0 }]);
  assert.equal(s[ID].recomputations, 1);
  assert.equal(s[other].recomputations, 1);
});

test('mergeIndex keeps newest and caps', () => {
  const old = [{ txId: 'a', firstBlock: 1, lastBlock: 1 }, { txId: 'b', firstBlock: 2, lastBlock: 2 }];
  const m = L.mergeIndex(old, { a: { txId: 'a', firstBlock: 5, lastBlock: 9, status: 'FINALIZED' } }, 1);
  assert.equal(m.length, 1);
  assert.equal(m[0].txId, 'a');
  assert.equal(m[0].firstBlock, 1);
});

test('classifySearch', () => {
  assert.equal(L.classifySearch('866000').kind, 'block');
  assert.equal(L.classifySearch('0xF13a25692f43F3CD9920EB5900885b75CFD15Ca8').kind, 'address');
  assert.equal(L.classifySearch('0x' + 'a'.repeat(64)).kind, 'hash');
  assert.equal(L.classifySearch('1322aman').kind, 'text');
  assert.equal(L.classifySearch(' ').kind, 'empty');
});

test('fmtGen', () => {
  assert.equal(L.fmtGen(10n ** 18n * 42000n), '42,000');
  assert.equal(L.fmtGen('1500000000000000000'), '1.5');
  assert.equal(L.fmtGen(0n), '0');
  assert.equal(L.fmtGen(1n, 4), '<0.0001');
});

test('txPerMinute ignores ArbOS system txs', () => {
  const sys = { to: L.ARBOS }, user = { to: '0x1' };
  const blocks = [{ timestamp: 0n, transactions: [sys, user] }, { timestamp: 60n, transactions: [sys, user, user] }];
  assert.equal(L.txPerMinute(blocks), 3);
});

test('epoch countdown helpers', () => {
  assert.equal(L.nextEpochAt(0, 1000, 500, 100), 1500);
  assert.equal(L.nextEpochAt(3, 1000, 500, 100), 1100);
  assert.equal(L.formatCountdown(90061), '1d 01h 01m 01s');
});

test('validatorStatus', () => {
  assert.equal(L.validatorStatus({ banned: true, self: 10, ePrimed: 0, epoch: 1 }), 'Banned');
  assert.equal(L.validatorStatus({ quarantined: true, self: 10, ePrimed: 0, epoch: 1 }), 'Quarantined');
  assert.equal(L.validatorStatus({ self: 0, ePrimed: 0, epoch: 1 }), 'No stake');
  assert.equal(L.validatorStatus({ self: 90, ePrimed: 2, epoch: 3 }), 'Primed');
  assert.match(L.validatorStatus({ self: 90, ePrimed: 0, epoch: 0 }), /epoch 0/);
  assert.match(L.validatorStatus({ self: 90, ePrimed: 5, epoch: 3 }), /primes at epoch 5/);
});

test('calldataStrings pulls method names out of GenLayer calldata', () => {
  const hex = '0xf852b84f1600747570646174655f73746f7261676504617267730d';
  assert.ok(L.calldataStrings(hex).some((s) => s.includes('update_storage')));
});

test('feeRows labels roles and aggregates chunks', () => {
  const rows = L.feeRows([
    { recipients: ['0xL', '0xV'], amounts: [12n, 5n] },
    { recipients: ['0xV', '0xS'], amounts: [5n, 1n] },
  ], { leader: '0xl', validators: ['0xv'], sender: '0xs' });
  assert.deepEqual(rows.map((r) => [r.role, r.amount]), [['Leader', '12'], ['Validator', '10'], ['Sender (refund)', '1']]);
});

test('a late VoteRevealed after TransactionAccepted does not move status backwards', () => {
  const s = L.summarizeEvents([ev('NewTransaction', {}, 1), ev('TransactionAccepted', {}, 5, 0), ev('VoteRevealed', {}, 5, 1)])[ID];
  assert.equal(s.status, 'ACCEPTED');
  const u = L.summarizeEvents([ev('NewTransaction', {}, 1), ev('TransactionUndetermined', {}, 2), ev('TransactionActivated', { leader: '0xL' }, 3)])[ID];
  assert.equal(u.status, 'PROPOSING');
});
