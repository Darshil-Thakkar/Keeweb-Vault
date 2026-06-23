const VAULT_STEPUP_TOKEN_KEY = 'vaultStepupToken';

export const getVaultStepupToken = () => {
  return sessionStorage.getItem(VAULT_STEPUP_TOKEN_KEY);
};

export const setVaultStepupToken = (token) => {
  if (typeof token === 'string' && token.trim()) {
    sessionStorage.setItem(VAULT_STEPUP_TOKEN_KEY, token.trim());
  }
};

export const clearVaultStepupToken = () => {
  sessionStorage.removeItem(VAULT_STEPUP_TOKEN_KEY);
};
