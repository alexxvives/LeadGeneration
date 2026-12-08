/**
 * Email finder: extraction, ranking, SSRF guard (redirect-safe), crawl.
 * Run: npx esbuild scripts/tests/email-finder.test.ts --bundle --platform=node --format=esm \
 *   --tsconfig=tsconfig.json --external:node:* --outfile=/tmp/ef.mjs && node /tmp/ef.mjs
 */
import assert from "node:assert/strict";
import {
  cleanFoundEmail,
  decodeCfEmail,
  extractEmailsFromHtml,
  isSkippedWebsiteHost,
  rankEmails,
} from "@/lib/email-finder/extract";
import { assertSafeFetchUrl, safeFetchHtml, UnsafeUrlError } from "@/lib/email-finder/ssrf";
import { crawlForEmails, discoverLinks } from "@/lib/email-finder/crawl";

// ── Extraction ──
assert.equal(cleanFoundEmail("mailto:Info@Clinica.es?subject=Hola"), "info@clinica.es");
assert.equal(cleanFoundEmail("info%40clinica.es"), "info@clinica.es");
assert.equal(cleanFoundEmail("contacto@clinica.es."), "contacto@clinica.es");

// Rejections
for (const bad of [
  "sentry@wixpress.com",
  "abc@sentry.io",
  "user@example.com",
  "email@domain.com",
  "noreply@clinica.es",
  "no-reply@clinica.es",
  "your@email",
  "logo@2x.png",
  "sprite@2x.jpg",
  "imagen@foto.webp",
  "help.es@booksy.com",
  "name@empresa.com",
  "x@site.123",
  "hola@clinica.zzzzqq",
]) {
  assert.equal(cleanFoundEmail(bad), null, `should reject ${bad}`);
}

// Cloudflare email protection
const cf = (() => {
  const key = 0x5a;
  const s = "info@clinica.es";
  return [key, ...[...s].map((c) => c.charCodeAt(0) ^ key)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
})();
assert.equal(decodeCfEmail(cf), "info@clinica.es");

const html = `
<html><body>
<a href="mailto:hola@clinica.es">Escríbenos</a>
<span class="__cf_email__" data-cfemail="${cf}">[email&#160;protected]</span>
<p>info [at] clinica [dot] es</p>
<p>ventas (arroba) clinica (punto) es</p>
<p>Contacto: contacto&#64;clinica.es</p>
<p>reservas arroba clinica.es</p>
<img src="logo@2x.png">
<script>var a="tracker@sentry.io"</script>
</body></html>`;
const got = extractEmailsFromHtml(html, "https://clinica.es/", "home").map((c) => c.email).sort();
assert.deepEqual(got, [
  "contacto@clinica.es",
  "hola@clinica.es",
  "info@clinica.es",
  "reservas@clinica.es",
  "ventas@clinica.es",
]);

// ── Ranking ──
const ranked = rankEmails(
  [
    { email: "clinica@gmail.com", page: "contact", sourceUrl: "https://clinica.es/contacto", viaMailto: false },
    { email: "ventas@clinica.es", page: "home", sourceUrl: "https://clinica.es/", viaMailto: false },
    { email: "info@clinica.es", page: "legal", sourceUrl: "https://clinica.es/aviso-legal", viaMailto: false },
    { email: "agency@otraagencia.com", page: "legal", sourceUrl: "https://clinica.es/aviso-legal", viaMailto: false },
    { email: "home@gmail.com", page: "home", sourceUrl: "https://clinica.es/", viaMailto: false },
  ],
  "https://www.clinica.es/",
);
assert.deepEqual(
  ranked.map((r) => r.email),
  ["info@clinica.es", "ventas@clinica.es", "clinica@gmail.com"],
);

// Subdomain website: shop.marca.com → marca.com emails count as same domain
assert.equal(
  rankEmails(
    [{ email: "info@marca.com", page: "home", sourceUrl: "x", viaMailto: false }],
    "https://shop.marca.com/",
  )[0]?.email,
  "info@marca.com",
);

// Social / marketplace hosts
for (const w of [
  "https://www.instagram.com/clinica",
  "https://facebook.com/x",
  "https://linktr.ee/x",
  "https://www.google.com/maps/place/x",
  "https://maps.app.goo.gl/abc",
  "https://booksy.com/es-es/1",
  "https://www.treatwell.es/x",
  "https://www.topdoctors.es/doctor/x",
  "https://www.doctoralia.es/x",
]) {
  assert.equal(isSkippedWebsiteHost(w), true, `should skip ${w}`);
}
assert.equal(isSkippedWebsiteHost("https://clinica.es"), false);

// ── SSRF guard ──
for (const bad of [
  "http://localhost/",
  "http://127.0.0.1/",
  "http://10.0.0.5/",
  "http://192.168.1.1/",
  "http://172.16.0.1/",
  "http://169.254.169.254/latest/meta-data/",
  "http://0.0.0.0/",
  "http://100.64.0.1/",
  "http://[::1]/",
  "http://[fd00::1]/",
  "http://[fe80::1]/",
  "http://[::ffff:127.0.0.1]/",
  "http://2130706433/",
  "http://0x7f000001/",
  "ftp://example.com/",
  "file:///etc/passwd",
  "http://user:pass@example.com/",
  "http://example.com:8080/",
  "http://intranet/",
  "http://db.internal/",
]) {
  assert.throws(() => assertSafeFetchUrl(bad), UnsafeUrlError, `should block ${bad}`);
}
assert.equal(assertSafeFetchUrl("https://clinica.es/contacto").hostname, "clinica.es");
assert.equal(assertSafeFetchUrl("http://8.8.8.8/").hostname, "8.8.8.8");

// Redirects: public → private is blocked; hop limit 3
function fakeFetch(routes: Record<string, { status: number; location?: string; body?: string }>) {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const u = String(input);
    calls.push(u);
    const r = routes[u] ?? { status: 404 };
    const headers = new Headers();
    if (r.location) headers.set("location", r.location);
    if (r.body) headers.set("content-type", "text/html");
    return new Response(r.body ?? null, { status: r.status, headers });
  }) as typeof fetch;
  return { impl, calls };
}

{
  const { impl, calls } = fakeFetch({
    "https://clinica.es/": { status: 302, location: "http://169.254.169.254/" },
  });
  assert.equal(await safeFetchHtml("https://clinica.es/", { fetchImpl: impl }), null);
  assert.deepEqual(calls, ["https://clinica.es/"]);
}
{
  const { impl, calls } = fakeFetch({
    "https://a.com/": { status: 301, location: "https://b.com/" },
    "https://b.com/": { status: 301, location: "https://c.com/" },
    "https://c.com/": { status: 301, location: "https://d.com/" },
    "https://d.com/": { status: 301, location: "https://e.com/" },
    "https://e.com/": { status: 200, body: "<p>ok</p>" },
  });
  assert.equal(await safeFetchHtml("https://a.com/", { fetchImpl: impl }), null);
  assert.equal(calls.length, 4); // initial + 3 hops
}
{
  const { impl } = fakeFetch({
    "https://a.com/": { status: 301, location: "/contacto" },
    "https://a.com/contacto": { status: 200, body: "<a href='mailto:info@a.com'>x</a>" },
  });
  const r = await safeFetchHtml("https://a.com/", { fetchImpl: impl });
  assert.equal(r?.ok, true);
  assert.equal(r?.url, "https://a.com/contacto");
}

// ── Link discovery + crawl ──
const home = `
<a href="/contacto/">Contacto</a>
<a href="https://clinica.es/aviso-legal">Aviso legal</a>
<a href="https://instagram.com/clinica">IG</a>
<a href="/blog">Blog</a>`;
const links = discoverLinks(home, "https://clinica.es/");
assert.deepEqual(
  links.map((l) => [l.url, l.kind]),
  [
    ["https://clinica.es/contacto/", "contact"],
    ["https://clinica.es/aviso-legal", "legal"],
  ],
);

{
  // Homepage has only a gmail → keep going; contact page has same-domain.
  const { impl, calls } = fakeFetch({
    "https://clinica.es/": {
      status: 200,
      body: `<p></p><p>clinica@gmail.com</p><a href="/contacto">Contacto</a>`,
    },
    "https://clinica.es/contacto": { status: 200, body: `<a href="mailto:info@clinica.es">mail</a>` },
  });
  const r = await crawlForEmails("clinica.es", { fetchImpl: impl });
  assert.equal(r.status, "found");
  assert.equal(r.ranked[0]?.email, "info@clinica.es");
  assert.ok(calls.includes("https://clinica.es/contacto"));
}
{
  const { impl } = fakeFetch({});
  const r = await crawlForEmails("https://www.topdoctors.es/doctor/x", { fetchImpl: impl });
  assert.equal(r.status, "skipped_social");
}
{
  const { impl } = fakeFetch({ "https://clinica.es/": { status: 200, body: "<p>sin correo</p>" } });
  const r = await crawlForEmails("https://clinica.es/", { fetchImpl: impl });
  assert.equal(r.status, "no_email");
}

console.log("email-finder tests: ok");
