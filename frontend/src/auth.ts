import {
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from "@azure/msal-browser";
import { apiScope, config } from "./config";

// Microsoft Entra ID sign-in (authorization code flow with PKCE, handled by MSAL).
export const msal = new PublicClientApplication({
  auth: {
    clientId: config.entraClientId,
    authority: `https://login.microsoftonline.com/${config.entraTenantId}`,
    redirectUri: `${window.location.origin}/`,
    postLogoutRedirectUri: `${window.location.origin}/`,
  },
  cache: { cacheLocation: "sessionStorage" },
});

export const loginRequest = { scopes: [apiScope] };

/** Initializes MSAL and finishes a sign-in redirect if we are coming back from one. */
export async function initAuth(): Promise<AccountInfo | null> {
  await msal.initialize();
  const result = await msal.handleRedirectPromise();
  const account = result?.account ?? msal.getAllAccounts()[0] ?? null;
  if (account) msal.setActiveAccount(account);
  return account;
}

/** Returns an access token for our API, refreshing silently when possible. */
export async function getAccessToken(): Promise<string> {
  const account = msal.getActiveAccount();
  if (!account) throw new Error("Not signed in");
  try {
    const result = await msal.acquireTokenSilent({ ...loginRequest, account });
    return result.accessToken;
  } catch (err) {
    if (err instanceof InteractionRequiredAuthError) {
      await msal.acquireTokenRedirect({ ...loginRequest, account });
    }
    throw err;
  }
}
