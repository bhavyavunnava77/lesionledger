import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// With `npm run dev:lan`, phones on the same Wi-Fi open the dev server at this computer's own
// network address; Next blocks dev scripts from any host but localhost unless listed, and
// the page then never hydrates. Only this machine's addresses are allowed.
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .flatMap((a) => (a && a.family === "IPv4" && !a.internal ? [a.address] : []));

// Headers a browser honours on every page: no MIME sniffing, no framing by other sites,
// no referrer details across sites, and none of the device features this app never uses.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // A research prototype: search engines are asked not to list any copy of it.
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  // The parts of a content policy that cannot break the viewers: no framing, no <base> or form
  // pointing elsewhere, no plug-ins. Scripts are not restricted by it (SECURITY.md says why).
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  // The public copy is only ever served over HTTPS (CloudFront); a local copy is plain HTTP on localhost.
  ...(process.env.LESIONLEDGER_PUBLIC === "1" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
];

const nextConfig: NextConfig = {
  // A production build can be made beside a running dev server: NEXT_DIST_DIR=.next-build npm run build
  distDir: process.env.NEXT_DIST_DIR || ".next",
  devIndicators: false,
  poweredByHeader: false,
  // The image resizer serves only the pictures imported by the pages (public/site), never the
  // scan tiles under /data or anything else a caller names.
  images: { localPatterns: [{ pathname: "/_next/static/media/**", search: "" }] },
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
  allowedDevOrigins: lanAddresses,
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
