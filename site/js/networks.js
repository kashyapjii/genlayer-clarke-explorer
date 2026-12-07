// GenLayer deployments on chain 4221 (rpc.testnet-chain.genlayer.com).
// Clarke and Bradbury are separate deployments of the same Phase 3 contracts on one EVM chain.
// Main addresses come from genlayer-js `testnetClarke` / `testnetBradbury`; the rest were resolved
// from each deployment's AddressManager (ConsensusData.addressManager().getAddress(name)).

export const CHAIN = { id: 4221, rpc: 'https://rpc.testnet-chain.genlayer.com/', officialExplorer: 'https://scan.testnet-chain.genlayer.com' };

export const NETWORKS = {
  clarke: {
    key: 'clarke',
    name: 'Testnet Clarke',
    sdkChain: 'testnetClarke',
    deployBlock: 713900,
    contracts: {
      ConsensusMain: '0xa44222E0beDaB12329557499ae6E555b1c9D02ee',
      ConsensusData: '0x16Ef1E1EF400A7fE0e572445974b95DA17370de9',
      ConsensusDataBigRounds: '0xC2a4B9bce84CEE6906B0119F10DA59c1B4f66222',
      RoundsStorage: '0xefD3b249591a0fBe1cdf6d3b4e36e7D8Dee7d4C4',
      TransactionManager: '0xd0FC10616646899D7a469D8de0fffaD336D307BC',
      Messages: '0x9340438064e2B0479427629b7F4766896445E2C7',
      Queues: '0x3540DA902F3904eb764Eb893Be701c69f8E21909',
      Staking: '0x711d111510Af2Bb35c3929b709677a1E9f8ffce2',
      FeeManager: '0xd072dce2439d46C1F972810C6593D744c919b48a',
      Appeals: '0xd6a836eb592Dd0b216f65bDc954Ca5bCff5DDaa2',
      Idleness: '0x86e53f1775BdC173468D4fA2d87154dbbB0889F2',
      GhostFactory: '0x118c424346Ee0452Af1fbE0D51443dDF03756586',
      GenManager: '0x24Cc45e762205B237F2e5cfF35e4c8138a1Cb44B',
      NFTMinter: '0x64fCbD74802DF50CAD6E73189742f937AabB7DeF',
      AddressManager: '0xA79dA7c238905fD0F10298cD579B0733ad1B1d0E',
    },
  },
  bradbury: {
    key: 'bradbury',
    name: 'Testnet Bradbury',
    sdkChain: 'testnetBradbury',
    deployBlock: null,
    contracts: {
      ConsensusMain: '0x0f4F0e05475723790E4a2ed0598370783C300926',
      ConsensusData: '0x2247b85b7ca7fb1Fea990b4aFAB4328D9c597f28',
      ConsensusDataBigRounds: '0xC2c9c75a8F90A02CCf4F04bAD5d8f54DFf598056',
      RoundsStorage: '0xa6bdB728B82c23786D6e3CAfc0B97235490A64Fb',
      TransactionManager: '0x0D0bb0B33A0A781385E148286B0F12F6C085942e',
      Messages: '0x6dE24De6299C81E4302D12a53191b204C8924c79',
      Queues: '0x29F80b0240Da2f549A05B6C83FbED0396A4B6363',
      Staking: '0xcE16862EAf10B97A0619BeBb662991fb4a52e346',
      FeeManager: '0x8E8B6194020dB1CbEf9C6c9dcFeE8FfF1e5E33c3',
      Appeals: '0x10F2d70ABB8F588f96bEB1a02c99163EB75A2CF1',
      Idleness: '0xB33dDcDF61bd941293e82e09e68bc91bF638CD02',
      GhostFactory: '0xFE1173e275F0f496B54a68CEA75be0DE94C18ec0',
      GenManager: '0x5fCDfB221dcd20aCc6e42C1ab8f705CCD5f3d222',
      NFTMinter: '0x0c921E00351d3c44AcDDF5D87103789E841dAe1e',
      AddressManager: '0x0192C6C9482251790965B7136352B26234d81d79',
    },
  },
};

/** address(lowercase) -> { net, name } for labelling any system contract of either deployment. */
export function knownContracts() {
  const m = { '0x00000000000000000000000000000000000a4b05': { net: null, name: 'ArbOS (system)' } };
  for (const n of Object.values(NETWORKS)) for (const [name, a] of Object.entries(n.contracts)) m[a.toLowerCase()] = { net: n.key, name };
  return m;
}

export const SEAT_TRACKER = 'https://kashyapjii.github.io/genlayer-clarke-seat-tracker/';
