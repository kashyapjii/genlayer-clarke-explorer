// Browser bundle: viem + the official genlayer-js SDK (chain configs + consensus-aware tx decoding).
export { createPublicClient, http, formatEther, getAddress, isAddress, parseAbi, parseEventLogs, decodeFunctionData, decodeErrorResult, toFunctionSelector, hexToString, size } from 'viem';
export { createClient } from 'genlayer-js';
export { testnetClarke, testnetBradbury } from 'genlayer-js/chains';
