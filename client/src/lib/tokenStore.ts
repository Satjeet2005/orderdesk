// The access token lives only in this module's memory: never localStorage or sessionStorage.
// A page reload loses it on purpose; the httpOnly refresh cookie restores the session.
let accessToken: string | null = null;

export const getAccessToken = (): string | null => accessToken;
export const setAccessToken = (token: string): void => {
  accessToken = token;
};
export const clearAccessToken = (): void => {
  accessToken = null;
};
