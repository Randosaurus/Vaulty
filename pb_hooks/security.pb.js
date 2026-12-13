/// <reference path="../pb_data/types.d.ts" />

// The Verwalter (superuser) only through the SSH tunnel, never from outside (Prüfrunde 5, Fund 6): Caddy marks
// every request it passes on (server/Caddyfile, X-Tresor-Extern), the tunnel goes straight to PocketBase.
// Without this, a Verwalter token made from a copy of the database would work from the internet, and the
// Stempel does not apply to the Verwalter.
routerUse((e) => {
  if (e.request.header.get("X-Tresor-Extern") && e.hasSuperuserAuth()) throw new ForbiddenError("Verwaltung nur über den SSH-Tunnel.");
  return e.next();
});

// Security headers for every response (app and API), set by PocketBase itself so they also
// apply locally. The Content-Security-Policy only lets our own files run and only allows
// connections to us and OpenAI. It makes loading foreign code hard; it cannot stop an injected
// script from sending data out (e.g. to us or to OpenAI with a foreign key), so the real
// protection is that no foreign code gets in at all. Violations are logged (see
// /api/tresor/csp-report) so we notice breakage.
routerUse((e) => {
  // Encoded "/" or "\" in the path: Caddy checks its allowlist on the decoded path, PocketBase
  // routes on the encoded one (Prüfbericht 02, Fund 6). Our app never sends such paths.
  // Go keeps no raw path for "%5C" (it is the standard encoding of "\"), so the decoded path is
  // checked for "\" as well (Prüfrunde 2, A14).
  const raw = e.request.url.rawPath || "";
  if (/%2f|%5c/i.test(raw) || (e.request.url.path || "").indexOf("\\") >= 0) throw new BadRequestError("Ungültiger Pfad.");

  const h = e.response.header();
  h.set(
    "Content-Security-Policy",
    [
      "default-src 'none'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "worker-src 'self' blob:",
      "style-src 'self'",
      "img-src 'self' blob: data:",
      "font-src 'self' data:",
      // Only the two OpenAI addresses the app uses (Prüfrunde 2, A14), so no other OpenAI path (e.g. file
      // upload): reading and questions, and the meaning fingerprints for "Vaulty fragen" (B6).
      "connect-src 'self' https://api.openai.com/v1/chat/completions https://api.openai.com/v1/embeddings blob: data:",
      "manifest-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "report-uri /api/tresor/csp-report",
    ].join("; ")
  );
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("X-XSS-Protection", "0");
  h.set("Referrer-Policy", "no-referrer");
  h.set("Cross-Origin-Opener-Policy", "same-origin");

  // Page files are locked bytes: never cache them, never let a browser treat them as a page.
  const path = e.request.url.path || "";
  if (path.indexOf("/api/files/") === 0 && path !== "/api/files/token") {
    h.set("Content-Security-Policy", "sandbox; default-src 'none'");
    h.set("Cache-Control", "private, no-store");
  }
  return e.next();
});

routerAdd("POST", "/api/tresor/csp-report", (e) => {
  // Anyone can post here: read little, keep only short single-line values.
  const clean = (v) => String(v || "?").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 200);
  try {
    const raw = toString(e.request.body, 4000);
    const r = (JSON.parse(raw) || {})["csp-report"] || {};
    console.log("CSP blocked:", clean(r["violated-directive"]), clean(r["blocked-uri"]), "on", clean(r["document-uri"]));
  } catch (err) {
    console.log("CSP report (unreadable)");
  }
  return e.noContent(204);
});
