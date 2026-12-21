/**
 * Admin URL rules: the login path, the post-login destination and the
 * optimistic redirect the proxy performs. Pure functions so the open-redirect
 * protection is unit tested.
 */

export const ADMIN_ROOT = "/admin";
export const ADMIN_LOGIN_PATH = "/admin/login";
export const ADMIN_DENIED_PATH = "/admin/denied";

/** The login URL, preserving the page the user wanted when it is safe. */
export function adminLoginPath(returnTo?: string): string {
  const safe = safeAdminNext(returnTo);

  return safe === ADMIN_ROOT
    ? ADMIN_LOGIN_PATH
    : `${ADMIN_LOGIN_PATH}?next=${encodeURIComponent(safe)}`;
}

/**
 * Only same-app admin pages are accepted as a post-login destination.
 *
 * Rejects absolute URLs (`//host`, `https://host`), backslashes (some browsers
 * treat `\` as `/`) and control characters, so a crafted `next` can never send
 * a freshly signed-in staff member to another site.
 */
export function safeAdminNext(value: unknown): string {
  if (typeof value !== "string") {
    return ADMIN_ROOT;
  }

  const candidate = value.trim();

  if (/[\\\r\n\t]/.test(candidate)) {
    return ADMIN_ROOT;
  }

  if (candidate !== ADMIN_ROOT && !candidate.startsWith(`${ADMIN_ROOT}/`)) {
    return ADMIN_ROOT;
  }

  // Never bounce back to the login (or denied) page after signing in.
  if (candidate === ADMIN_LOGIN_PATH || candidate.startsWith(`${ADMIN_LOGIN_PATH}?`)) {
    return ADMIN_ROOT;
  }

  if (candidate === ADMIN_DENIED_PATH || candidate.startsWith(`${ADMIN_DENIED_PATH}?`)) {
    return ADMIN_ROOT;
  }

  return candidate;
}

/**
 * Optimistic check used by the proxy: where to send a request before the page
 * renders, or null to continue. Only the login path is public; every other
 * admin path needs a signed-in user. This reads the verified claims only - the
 * staff role is resolved later, per page, from the database.
 */
export function adminRedirectTarget(pathname: string, signedIn: boolean): string | null {
  if (pathname !== ADMIN_ROOT && !pathname.startsWith(`${ADMIN_ROOT}/`)) {
    return null;
  }

  if (pathname === ADMIN_LOGIN_PATH) {
    return null;
  }

  return signedIn ? null : adminLoginPath(pathname);
}
