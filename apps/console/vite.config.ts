import { defineConfig } from "vite";

/**
 * The console is served from its own origin and talks to the world's origin directly, with no proxy:
 * the world must name the console's origin (`--client-origin`, its `CLIENT_ORIGINS`) for the browser
 * to read its answers. `CLOCKGROVE_WORLD_ORIGIN` is the world the sign-in field starts with; the owner
 * may enter another.
 */
export default defineConfig({
  define: {
    __CLOCKGROVE_WORLD_ORIGIN__: JSON.stringify(process.env.CLOCKGROVE_WORLD_ORIGIN ?? ""),
  },
  server: { host: "127.0.0.1" },
});
