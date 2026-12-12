import { asyncHandler } from '../utils/asyncHandler.js';
import { clearRefreshCookie, setRefreshCookie, REFRESH_COOKIE } from '../utils/cookies.js';
import * as authService from '../services/authService.js';
import { StaleRefreshError } from '../services/authService.js';

export const registerAgency = asyncHandler(async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.registerAgency(req.body);
  setRefreshCookie(res, refreshToken);
  res.status(201).json({ user, accessToken });
});

export const login = asyncHandler(async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.login(req.body);
  setRefreshCookie(res, refreshToken);
  res.json({ user, accessToken });
});

export const refresh = asyncHandler(async (req, res) => {
  try {
    const { accessToken, refreshToken } = await authService.refresh(req.cookies[REFRESH_COOKIE]);
    setRefreshCookie(res, refreshToken);
    res.json({ accessToken });
  } catch (err) {
    // A lost-race rejection must not clear the cookie: tabs share it and it now holds the winner's.
    if (!(err instanceof StaleRefreshError)) clearRefreshCookie(res);
    throw err;
  }
});

export const logout = asyncHandler(async (req, res) => {
  await authService.logout(req.cookies[REFRESH_COOKIE]);
  clearRefreshCookie(res);
  res.status(204).end();
});

export const me = asyncHandler(async (req, res) => {
  res.json({ user: await authService.getMe(req.user.id) });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.changePassword(
    req.user.id,
    req.body,
  );
  setRefreshCookie(res, refreshToken);
  res.json({ user, accessToken });
});
