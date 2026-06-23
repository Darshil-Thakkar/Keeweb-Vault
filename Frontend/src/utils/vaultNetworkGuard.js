const activeControllers = new Set();
let vaultLocked = true;
let vaultEpoch = 0;

export class VaultLockedError extends Error {
  constructor(message = 'Vault is locked') {
    super(message);
    this.name = 'VaultLockedError';
  }
}

const isAbortError = (error) => {
  if (!error) return false;
  if (error?.name === 'AbortError') return true;
  if (error?.code === 'ERR_CANCELED') return true;
  return false;
};

const mergeSignals = (signalA, signalB) => {
  if (!signalA) return signalB;
  if (!signalB) return signalA;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signalA, signalB]);
  }

  const bridge = new AbortController();
  const forwardAbort = () => {
    if (!bridge.signal.aborted) {
      bridge.abort();
    }
  };

  signalA.addEventListener('abort', forwardAbort, { once: true });
  signalB.addEventListener('abort', forwardAbort, { once: true });

  if (signalA.aborted || signalB.aborted) {
    forwardAbort();
  }

  return bridge.signal;
};

const assertVaultAvailable = (requestEpoch) => {
  if (vaultLocked) {
    throw new VaultLockedError('Vault locked while request was in progress');
  }

  if (requestEpoch !== vaultEpoch) {
    throw new VaultLockedError('Discarded stale response after vault lock/unlock transition');
  }
};

export const beginVaultScopedRequest = (existingSignal) => {
  if (vaultLocked) {
    throw new VaultLockedError('Vault is locked');
  }

  const controller = new AbortController();
  const epoch = vaultEpoch;
  activeControllers.add(controller);

  let finalized = false;
  const finalize = () => {
    if (finalized) return;
    finalized = true;
    activeControllers.delete(controller);
  };

  const signal = mergeSignals(existingSignal, controller.signal);
  if (signal?.aborted) {
    finalize();
  }

  return {
    signal,
    epoch,
    finalize,
    assertFresh: () => assertVaultAvailable(epoch)
  };
};

export const isVaultLockedRequestError = (error) => {
  if (!error) return false;
  if (error instanceof VaultLockedError) return true;

  const message = String(error?.message || '').toLowerCase();
  if (message.includes('vault locked')) return true;
  if (message.includes('stale response') && message.includes('vault')) return true;

  return false;
};

export const shouldSilenceVaultRequestError = (error) => {
  return isVaultLockedRequestError(error) || isAbortError(error);
};

export const markVaultUnlocked = () => {
  vaultLocked = false;
  vaultEpoch += 1;
};

export const markVaultLocked = () => {
  vaultLocked = true;
  vaultEpoch += 1;

  for (const controller of activeControllers) {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  }

  activeControllers.clear();
};

export const isVaultNetworkLocked = () => vaultLocked;