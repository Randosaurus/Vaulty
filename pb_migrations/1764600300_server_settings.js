/// <reference path="../pb_data/types.d.ts" />

// Server settings that must be the same on every install (no clicking in the admin UI):
// - Behind the HTTPS front (Caddy) every request comes from 127.0.0.1. PocketBase must read
//   the real visitor IP from X-Forwarded-For, otherwise the login brake below would lump
//   all visitors together. Caddy overwrites this header itself, so it cannot be faked.
// - Login brake: per IP at most 10 login attempts per 5 minutes and 3 first-run setup
//   attempts per 5 minutes. The remaining rules are PocketBase's usual defaults.
migrate((app) => {
  const settings = app.settings();
  unmarshal({
    trustedProxy: {
      headers: ["X-Forwarded-For"],
      useLeftmostIP: false,
    },
    rateLimits: {
      enabled: true,
      excludedIPs: [],
      rules: [
        { label: "*:auth", audience: "", duration: 300, maxRequests: 10 },
        { label: "POST /api/tresor/setup", audience: "", duration: 300, maxRequests: 3 },
        { label: "*:create", audience: "", duration: 5, maxRequests: 20 },
        { label: "/api/batch", audience: "", duration: 1, maxRequests: 3 },
        { label: "/api/", audience: "", duration: 10, maxRequests: 300 },
      ],
    },
  }, settings);
  app.save(settings);
}, (app) => {
  const settings = app.settings();
  unmarshal({
    trustedProxy: { headers: [], useLeftmostIP: false },
    rateLimits: { enabled: false },
  }, settings);
  app.save(settings);
});
