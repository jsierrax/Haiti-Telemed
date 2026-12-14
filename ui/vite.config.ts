import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// In development the page talks to the demo backend (npm run serve) through this proxy.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test/setup.ts"],
    // The same reason: a test that renders a page and waits can take more than the default 5 s.
    testTimeout: 20_000,
  },
});
