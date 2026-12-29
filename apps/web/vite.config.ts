import { defineConfig } from "vite";

const defaultMarketSource = process.env.DEFAULT_MARKET_SOURCE ?? process.env.VITE_DEFAULT_MARKET_SOURCE ?? "fixture";
if (defaultMarketSource !== "fixture" && defaultMarketSource !== "observed") {
  throw new Error("Invalid DEFAULT_MARKET_SOURCE configuration.");
}

export default defineConfig({
  esbuild: { jsx: "automatic" },
  define: {
    __MP_DEFAULT_MARKET_SOURCE_ENV__: JSON.stringify(defaultMarketSource),
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": { target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3001" },
      "/ws": { target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3001", ws: true },
    },
  },
});
