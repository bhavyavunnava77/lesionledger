// Who may ask this server to spend, to save or to read a private account.
//
// The app has no sign-in, so two rules stand in for one on those routes:
//   1. The request comes from this app's own pages (same origin), not from another site
//      open in the same browser.
//   2. The address the browser used (the Host header) is this computer, or a host the owner
//      listed in LESIONLEDGER_ALLOWED_HOSTS. A page on another name that was pointed at this
//      computer (DNS rebinding) passes rule 1 but not rule 2.
// Pages and display files are not restricted: they can still be opened from a phone on the
// same network. Neither rule stops a program on that network that writes its own headers;
// only an address that others cannot reach does.

export const HOSTS_ENV = "LESIONLEDGER_ALLOWED_HOSTS";
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** "name", "name:port" or "[::1]:port" as its two parts, lower-cased; null when it is not a host. */
function parts(host: string): { name: string; port: string | null } | null {
  const m = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(host.trim());
  return m ? { name: m[1].toLowerCase(), port: m[2] ?? null } : null;
}

/**
 * True for this computer's own names on any port, and for the hosts listed in `extra`
 * (comma-separated host or host:port; a host without a port allows every port).
 */
export function hostAllowed(host: string | null | undefined, extra: string | undefined = process.env[HOSTS_ENV]): boolean {
  const h = host ? parts(host) : null;
  if (!h) return false;
  if (LOCAL.has(h.name)) return true;
  return (extra ?? "").split(",").some((entry) => {
    const e = parts(entry);
    return Boolean(e) && e!.name === h.name && (e!.port === null || e!.port === h.port);
  });
}

/** The three header values the rules read. */
export type Asked = { site: string | null; origin: string | null; host: string | null };
export const asked = (req: Request): Asked => ({ site: req.headers.get("sec-fetch-site"), origin: req.headers.get("origin"), host: req.headers.get("host") });

/** "site": not from this app's own pages. "host": from them, but at an address that is not on the list. */
export type Refused = "site" | "host" | null;

const originIsHost = (origin: string, host: string) => {
  try { return new URL(origin).host.toLowerCase() === host.trim().toLowerCase(); } catch { return false; }
};

/** A request that spends or saves (a POST): it must name its origin, and the origin must be this app. */
export function writeRefused(a: Asked, extra?: string): Refused {
  if (a.site && a.site !== "same-origin") return "site";
  if (!a.origin || !a.host || !originIsHost(a.origin, a.host)) return "site";
  return hostAllowed(a.host, extra) ? null : "host";
}

/**
 * A request that only reads (a GET). Browsers send no Origin with a same-origin GET, so its
 * absence is not held against it; an address typed by hand ("none") and a request with no
 * browser behind it are the owner's own.
 */
export function readRefused(a: Asked, extra?: string): Refused {
  if (a.site && a.site !== "same-origin" && a.site !== "none") return "site";
  if (!a.host || (a.origin && !originIsHost(a.origin, a.host))) return "site";
  return hostAllowed(a.host, extra) ? null : "host";
}

/** True when a request that spends or saves comes from this app's own pages at an address on the list. */
export const sameOrigin = (req: Request) => writeRefused(asked(req)) === null;

export const HOST_MESSAGE = `This address is not on this server's list. Requests that spend, save or read a private account are answered on localhost only, or on a host named in ${HOSTS_ENV} (host or host:port, comma-separated; restart after changing it).`;

/** Why a request is refused, in words, or null. `notThisApp` is the route's own sentence for a request from elsewhere. */
export const whyRefused = (why: Refused, notThisApp: string): string | null => (why === "host" ? HOST_MESSAGE : why === "site" ? notThisApp : null);

/**
 * This server's address as others reach it, for links that leave it (the CDS cards). The
 * request's own URL will not do: the framework builds it from the address the server
 * listens on (localhost and its port), not from the address the caller used.
 *   1. LESIONLEDGER_BASE_URL, when set.
 *   2. The Host header with the forwarded protocol, when that host is on the list above.
 *   3. The request's own origin.
 */
export function publicBase(x: { configured?: string | null; host: string | null; forwardedProto: string | null; fallback: string }, extra?: string): string {
  const set = x.configured?.trim();
  if (set) {
    try {
      const u = new URL(set);
      if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
    } catch { /* not an address: fall through */ }
  }
  if (x.host && hostAllowed(x.host, extra)) return `${x.forwardedProto?.split(",")[0].trim().toLowerCase() === "https" ? "https" : "http"}://${x.host.trim().toLowerCase()}`;
  return x.fallback;
}

export const baseOf = (req: Request) =>
  publicBase({ configured: process.env.LESIONLEDGER_BASE_URL, host: req.headers.get("host"), forwardedProto: req.headers.get("x-forwarded-proto"), fallback: new URL(req.url).origin });
