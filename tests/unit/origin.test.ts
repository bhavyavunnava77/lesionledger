import { describe, expect, it } from "vitest";
import { HOST_MESSAGE, HOSTS_ENV, hostAllowed, publicBase, readRefused, whyRefused, writeRefused } from "@/lib/server/origin";

// The app has no sign-in. The routes that spend, save or read a private account answer this
// app's own pages only, and only at this computer's own address or one the owner listed.

describe("the addresses that may spend or save", () => {
  it("are this computer's own names on any port", () => {
    for (const h of ["localhost", "localhost:3130", "LOCALHOST:3000", "127.0.0.1:3130", "[::1]:3130", "[::1]"]) expect(hostAllowed(h, ""), h).toBe(true);
  });
  it("are no other address unless the owner lists it", () => {
    for (const h of ["192.168.1.20:3130", "evil.example:3130", "localhost.evil.example", "127.0.0.1.nip.io:3130", "", null, undefined, "local host", "a/b", "user@localhost"]) expect(hostAllowed(h, ""), String(h)).toBe(false);
  });
  it("take a listed host with its port exactly, and a listed host without a port on every port", () => {
    const list = "192.168.1.20:3130, Ledger.Example.org ,, not a host";
    expect(hostAllowed("192.168.1.20:3130", list)).toBe(true);
    expect(hostAllowed("192.168.1.20:4000", list)).toBe(false);
    expect(hostAllowed("192.168.1.20", list)).toBe(false);
    expect(hostAllowed("ledger.example.org", list)).toBe(true);
    expect(hostAllowed("ledger.example.org:8443", list)).toBe(true);
    expect(hostAllowed("other.example.org", list)).toBe(false);
  });
});

describe("a request that spends or saves", () => {
  const ours = { site: "same-origin", origin: "http://localhost:3130", host: "localhost:3130" };
  it("is taken from this app's own pages on this computer", () => {
    expect(writeRefused(ours, "")).toBeNull();
    expect(writeRefused({ ...ours, site: null }, "")).toBeNull(); // a browser too old to say, or the owner's own script
  });
  it("is refused from another site, from a plain form post, and without an origin", () => {
    expect(writeRefused({ site: "cross-site", origin: "https://example.org", host: "localhost:3130" }, "")).toBe("site");
    expect(writeRefused({ site: "same-site", origin: "http://localhost:9999", host: "localhost:3130" }, "")).toBe("site");
    expect(writeRefused({ site: null, origin: "https://example.org", host: "localhost:3130" }, "")).toBe("site");
    expect(writeRefused({ site: null, origin: "null", host: "localhost:3130" }, "")).toBe("site");
    expect(writeRefused({ site: null, origin: null, host: "localhost:3130" }, "")).toBe("site");
    expect(writeRefused({ site: "same-origin", origin: "http://localhost:3130", host: null }, "")).toBe("site");
  });
  it("is refused at a name that was pointed at this computer, though the page and the address agree (DNS rebinding)", () => {
    const rebound = { site: "same-origin", origin: "http://evil.example:3130", host: "evil.example:3130" };
    expect(writeRefused(rebound, "")).toBe("host");
    expect(whyRefused(writeRefused(rebound, ""), "Only this app.")).toBe(HOST_MESSAGE);
    expect(HOST_MESSAGE).toContain(HOSTS_ENV);
  });
  it("is refused at this computer's network address until the owner lists it", () => {
    const phone = { site: "same-origin", origin: "http://192.168.1.20:3130", host: "192.168.1.20:3130" };
    expect(writeRefused(phone, "")).toBe("host");
    expect(writeRefused(phone, "192.168.1.20:3130")).toBeNull();
  });
  it("says why in the route's own words when the request is from elsewhere", () => {
    expect(whyRefused("site", "Only this app's Export screen.")).toBe("Only this app's Export screen.");
    expect(whyRefused(null, "x")).toBeNull();
  });
});

describe("a request that only reads a private account", () => {
  it("needs no Origin header (browsers send none with a same-origin GET), but still this computer's address", () => {
    expect(readRefused({ site: "same-origin", origin: null, host: "localhost:3130" }, "")).toBeNull();
    expect(readRefused({ site: "none", origin: null, host: "localhost:3130" }, "")).toBeNull(); // typed into the address bar
    expect(readRefused({ site: null, origin: null, host: "127.0.0.1:3130" }, "")).toBeNull(); // curl on this computer
    expect(readRefused({ site: "same-origin", origin: null, host: "evil.example:3130" }, "")).toBe("host");
    expect(readRefused({ site: "same-origin", origin: null, host: "192.168.1.20:3130" }, "192.168.1.20")).toBeNull();
  });
  it("is refused when another site asks", () => {
    expect(readRefused({ site: "cross-site", origin: null, host: "localhost:3130" }, "")).toBe("site");
    expect(readRefused({ site: null, origin: "https://example.org", host: "localhost:3130" }, "")).toBe("site");
    expect(readRefused({ site: null, origin: null, host: null }, "")).toBe("site");
  });
});

describe("this server's address in the links it hands out", () => {
  const fallback = "http://localhost:3000"; // what the framework reports: where it listens, not where it was reached
  it("is the configured address when there is one", () => {
    expect(publicBase({ configured: "https://ledger.example.org/", host: "internal:3000", forwardedProto: "http", fallback }, "")).toBe("https://ledger.example.org");
    expect(publicBase({ configured: "  https://ledger.example.org/some/path ", host: null, forwardedProto: null, fallback }, "")).toBe("https://ledger.example.org");
  });
  it("is otherwise the address the caller used, when that address is on the list", () => {
    expect(publicBase({ host: "d111.cloudfront.net", forwardedProto: "https", fallback }, "d111.cloudfront.net")).toBe("https://d111.cloudfront.net");
    expect(publicBase({ host: "192.168.1.20:3130", forwardedProto: null, fallback }, "192.168.1.20:3130")).toBe("http://192.168.1.20:3130");
    expect(publicBase({ host: "localhost:3130", forwardedProto: "https, http", fallback }, "")).toBe("https://localhost:3130");
  });
  it("never takes an unlisted Host header, or a configured value that is not a web address, into a link", () => {
    expect(publicBase({ host: "evil.example", forwardedProto: "https", fallback }, "")).toBe(fallback);
    expect(publicBase({ configured: "javascript:alert(1)", host: "evil.example", forwardedProto: null, fallback }, "")).toBe(fallback);
    expect(publicBase({ configured: "not an address", host: null, forwardedProto: null, fallback }, "")).toBe(fallback);
  });
});
