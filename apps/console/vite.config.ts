import { defineConfig, type ProxyOptions } from "vite";

/**
 * The world the console talks to: a running Clockgrove runtime's origin (its scene endpoint's
 * origin). The console is served on the runtime's origin, so in development Vite forwards the
 * runtime's routes to it; the runtime checks a request's Origin, so the forwarded request carries
 * the runtime's own.
 */
const world = process.env.CLOCKGROVE_WORLD_ORIGIN;
const forward = (target: string, ws = false): ProxyOptions => ({
  target,
  ws,
  changeOrigin: true,
  configure(proxy) {
    proxy.on("proxyReq", (request) => {
      if (request.getHeader("origin") !== undefined) request.setHeader("origin", target);
    });
  },
});

export default defineConfig({
  server: {
    host: "127.0.0.1",
    ...(world === undefined
      ? {}
      : {
          proxy: {
            "/v1/projection": forward(world, true),
            "/v1/runtime": forward(world),
            "/api/auth": forward(world),
          },
        }),
  },
});
