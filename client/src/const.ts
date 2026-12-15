export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

export const API_ORIGIN = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export const startLogin = (options: { prompt?: "select_account" } = {}) => {
  const loginUrl = new URL(`${API_ORIGIN}/api/oauth/google`, window.location.origin);
  if (options.prompt) loginUrl.searchParams.set("prompt", options.prompt);
  window.location.assign(loginUrl.toString());
};
