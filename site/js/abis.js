// Human-readable ABI fragments used beyond what genlayer-js chain configs carry.
// Parse with viem's parseAbi. Signatures copied from genlayer-js 2.2.0 (ROUNDS_STORAGE_TRAIN_READ_ABI) and the genlayer CLI (VALIDATOR_WALLET_ABI).
export const ROUNDS_STORAGE = [
  'function getRoundNumber(bytes32 txId) view returns (uint256)',
  'function getLeaderIndex(bytes32 txId, uint256 round) view returns (uint256)',
  'function getVotesCommitted(bytes32 txId, uint256 round) view returns (uint256)',
  'function getVotesRevealed(bytes32 txId, uint256 round) view returns (uint256)',
  'function getAppealBond(bytes32 txId, uint256 round) view returns (uint256)',
  'function getRotationsLeft(bytes32 txId, uint256 round) view returns (uint256)',
  'function getResult(bytes32 txId, uint256 round) view returns (uint8)',
  'function getRoundValidatorsPage(bytes32 txId, uint256 round, uint256 offset, uint256 pageSize) view returns (address[] validators, uint256 total)',
  'function getValidatorVotes(bytes32 txId, uint256 round) view returns (uint8[] votes)',
  'function getValidatorResultHash(bytes32 txId, uint256 round) view returns (bytes32[] hashes)',
];
export const VALIDATOR_WALLET = [
  'function operator() view returns (address)',
  'function owner() view returns (address)',
  'function getIdentity() view returns ((string moniker, string logoUri, string website, string description, string email, string twitter, string telegram, string github, bytes extraCid))',
];
// ConsensusDataBigRounds (genlayer-js CONSENSUS_DATA_BIG_ROUNDS_TRAIN_ABI): the round's validator list lives here.
export const BIG_ROUNDS = [
  'function getRoundValidatorsPaged(bytes32 _txId, uint256 _round, uint256 _offset, uint256 _limit) view returns (address[] page, uint256 total)',
];
