import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// Phones on the same Wi-Fi open the dev server at this computer's own network
// address; Next blocks dev scripts from any host but localhost unless listed, and
// the page then never hydrates. Only this machine's addresses are allowed.
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .flatMap((a) => (a && a.family === "IPv4" && !a.internal ? [a.address] : []));

const nextConfig: NextConfig = {
  devIndicators: false,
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
