import { TokenResponse } from "expo-auth-session";
import { discovery } from "expo-auth-session/providers/google";
import * as SecureStore from "expo-secure-store";

// Public identifier, not a secret — safe to embed (Google's own docs treat
// "installed application" client IDs this way). Created 2026-07 in the
// PSA Slab Scanner Google Cloud project; see docs/brief.md for setup notes.
export const GOOGLE_IOS_CLIENT_ID = "135836639292-ehns3p0ovrurhip9nn5ja1gs536vconf.apps.googleusercontent.com";

const SECURE_STORE_KEY = "google_oauth_tokens";

/**
 * Token persistence + refresh, held behind this module so the rest of the
 * app never touches OAuth mechanics directly — per the brief's "connected
 * accounts" guidance, a second authenticated destination extends this same
 * pattern instead of bolting on its own. Tokens live in the keychain
 * (expo-secure-store), not the plain-text settings table.
 */
export async function saveGoogleTokens(tokens: TokenResponse): Promise<void> {
  await SecureStore.setItemAsync(SECURE_STORE_KEY, JSON.stringify(tokens.getRequestConfig()));
}

export async function clearGoogleTokens(): Promise<void> {
  await SecureStore.deleteItemAsync(SECURE_STORE_KEY);
}

async function loadGoogleTokens(): Promise<TokenResponse | null> {
  const raw = await SecureStore.getItemAsync(SECURE_STORE_KEY);
  return raw ? new TokenResponse(JSON.parse(raw)) : null;
}

export async function isGoogleConnected(): Promise<boolean> {
  return (await loadGoogleTokens()) !== null;
}

/** A valid access token, refreshing first if needed, or null if never connected (or refresh failed — treat as disconnected). */
export async function getValidGoogleAccessToken(): Promise<string | null> {
  const tokens = await loadGoogleTokens();
  if (!tokens) return null;
  if (!tokens.shouldRefresh()) return tokens.accessToken;
  if (!tokens.refreshToken) return null;

  try {
    const refreshed = await tokens.refreshAsync({ clientId: GOOGLE_IOS_CLIENT_ID }, discovery);
    await saveGoogleTokens(refreshed);
    return refreshed.accessToken;
  } catch {
    await clearGoogleTokens();
    return null;
  }
}
