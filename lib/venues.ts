/**
 * Where signed exchange requests may go. The API key and passphrase travel in
 * request headers, so the base URL is a credential boundary: one pointed at
 * any other host hands both to it on the next call. The stored setting can
 * be edited (and the store itself has been readable by others), so it is
 * checked again here, at the point of use, not only when it is saved.
 */
export const OKX_HOSTS = [
  "www.okx.com", "aws.okx.com", "my.okx.com", "app.okx.com", "eea.okx.com", "us.okx.com",
];
export const PIONEX_HOSTS = ["api.pionex.com"];

/** The URL reduced to https://<host> if the host is allowed, else null. */
export function allowedBaseUrl(v: unknown, hosts: string[]): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    if (u.protocol !== "https:" || !hosts.includes(u.hostname)) return null;
    return `https://${u.hostname}`;
  } catch {
    return null;
  }
}
