/**
 * DOM collision, overflow, and tap-target audit for the studio redesign.
 * Usage: BASE=http://localhost:3000 node scripts/studio-collision-audit.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";

const BASE = process.env.BASE || "http://localhost:3000";
const ARTIFACTS = "/opt/cursor/artifacts";
mkdirSync(ARTIFACTS, { recursive: true });

const VIEWS = [
  { name: "dashboard", path: "/app?view=dashboard" },
  { name: "search", path: "/app" },
  { name: "leads", path: "/app?view=leads" },
  { name: "outreach", path: "/app?view=outreach" },
  { name: "conversations", path: "/app?view=conversations" },
  { name: "calendar", path: "/app?view=calendar" },
  { name: "settings", path: "/app/settings" },
];

const VIEWPORTS = [
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1280x800", width: 1280, height: 800 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "390x844", width: 390, height: 844 },
];

const THEMES = ["light", "dark"];

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function overlap(a, b) {
  const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return ix > 1 && iy > 1;
}

async function dismissTour(page) {
  const skip = page.getByRole("button", { name: /skip|close|done|got it|not now/i });
  if (await skip.first().isVisible().catch(() => false)) {
    await skip.first().click().catch(() => undefined);
  }
  await page.keyboard.press("Escape").catch(() => undefined);
}

async function auditPage(page, label, mobile) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  check(
    `${label}: no horizontal overflow`,
    overflow.scrollWidth <= overflow.innerWidth + 1,
    `scrollWidth ${overflow.scrollWidth} > ${overflow.innerWidth}`,
  );

  const collisions = await page.evaluate(() => {
    const nodes = Array.from(
      document.querySelectorAll("button, a, input, select"),
    ).filter((el) => {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") return false;
      if (el.closest("[aria-hidden='true']")) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      if (r.bottom < 0 || r.top > window.innerHeight) return false;
      if (r.right < 0 || r.left > window.innerWidth) return false;
      const cx = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
      const cy = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2));
      const topEl = document.elementFromPoint(cx, cy);
      if (!topEl || !(el === topEl || el.contains(topEl))) {
        return false;
      }
      const inChrome =
        el.closest("header, nav, aside, [role='toolbar'], footer") ||
        el.closest(".studio-header") ||
        el.closest("[data-outreach-editor]")?.parentElement;
      return Boolean(inChrome);
    });

    const boxes = nodes.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        el,
        tag: el.tagName.toLowerCase(),
        text: (el.getAttribute("aria-label") || el.textContent || "")
          .trim()
          .slice(0, 40),
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        w: r.width,
        h: r.height,
      };
    });

    const hits = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ix > 2 && iy > 2) {
          hits.push(`${a.tag} "${a.text}" ∩ ${b.tag} "${b.text}"`);
        }
      }
    }
    return {
      hits,
      boxes: boxes.map(({ el: _el, ...rest }) => rest),
    };
  });

  check(
    `${label}: 0 overlapping header/toolbar controls`,
    collisions.hits.length === 0,
    collisions.hits.slice(0, 4).join("; "),
  );

  if (mobile) {
    const small = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll("button, a, input, select")) {
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;
        if (el.closest("[aria-hidden='true']")) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        if (r.bottom < 0 || r.top > window.innerHeight) continue;
        if (r.right < 0 || r.left > window.innerWidth) continue;
        const cx = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
        const cy = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2));
        const topEl = document.elementFromPoint(cx, cy);
        if (!topEl || !(el === topEl || el.contains(topEl))) continue;
        const label = el.closest("label");
        const hit = label ? label.getBoundingClientRect() : r;
        const w = Math.max(r.width, hit.width);
        const h = Math.max(r.height, hit.height);
        if (w + 0.5 < 40 || h + 0.5 < 40) {
          bad.push(
            `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}" ${Math.round(w)}x${Math.round(h)}`,
          );
        }
      }
      return bad;
    });
    check(
      `${label}: mobile tap targets ≥ 40px`,
      small.length === 0,
      small.slice(0, 6).join("; "),
    );
  }
}

async function maybeOpenDrawer(page) {
  const row = page.locator("table tbody tr").nth(1);
  if (await row.isVisible().catch(() => false)) {
    await row.click();
    await page.waitForTimeout(400);
    return true;
  }
  const card = page.locator("[data-tour='leads-table'] button, [data-tour='leads-table'] article").first();
  if (await card.isVisible().catch(() => false)) {
    await card.click().catch(() => undefined);
    await page.waitForTimeout(400);
    return true;
  }
  return false;
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/local/bin/google-chrome",
  args: ["--no-sandbox"],
});

try {
  for (const theme of THEMES) {
    for (const vp of VIEWPORTS) {
      console.log(`\n${theme} ${vp.name}`);
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        colorScheme: theme,
      });
      const page = await context.newPage();
      await page.addInitScript((t) => {
        localStorage.setItem("hermes-theme", t);
        localStorage.setItem("hermes_getting_started_v3", "done");
        try {
          const keys = Object.keys(localStorage);
          for (const k of keys) {
            if (k.includes("getting") || k.includes("tour")) localStorage.setItem(k, "done");
          }
        } catch {}
      }, theme);

      for (const view of VIEWS) {
        await page.goto(`${BASE}${view.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(900);
        await dismissTour(page);
        await page.evaluate((t) => {
          document.documentElement.setAttribute("data-theme", t);
        }, theme);
        await auditPage(
          page,
          `${theme} ${vp.name} ${view.name}`,
          vp.width <= 390,
        );

        if (view.name === "leads") {
          const opened = await maybeOpenDrawer(page);
          if (opened) {
            await auditPage(
              page,
              `${theme} ${vp.name} leaddrawer`,
              vp.width <= 390,
            );
            await page.keyboard.press("Escape");
          }
        }
      }

      const shotViews = ["dashboard", "search", "leads", "outreach", "settings"];
      if (vp.name === "1280x800" || vp.name === "390x844") {
        for (const view of VIEWS.filter((v) => shotViews.includes(v.name))) {
          await page.goto(`${BASE}${view.path}`, { waitUntil: "domcontentloaded" });
          await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => undefined);
          await page.waitForTimeout(900);
          await dismissTour(page);
          await page.evaluate((t) => {
            document.documentElement.setAttribute("data-theme", t);
          }, theme);
          if (theme === "light" || (theme === "dark" && vp.name === "1280x800" && view.name === "dashboard")) {
            if (view.name === "search") {
              const niche = page.getByPlaceholder("e.g. dentist clinics");
              if (await niche.isVisible().catch(() => false)) {
                await niche.fill("dentist clinics");
                await page.getByRole("button", { name: "Find leads" }).waitFor({ state: "visible" });
                await page.waitForFunction(() => {
                  const btn = [...document.querySelectorAll("button")].find((el) =>
                    (el.textContent || "").includes("Find leads"),
                  );
                  return Boolean(
                    btn &&
                      !btn.disabled &&
                      getComputedStyle(btn).opacity === "1",
                  );
                });
              }
            }
            if (view.name === "outreach") {
              const drafted = page.getByText("Cedar Smoke-Test Roofers Collective").first();
              if (await drafted.count()) {
                await drafted.scrollIntoViewIfNeeded().catch(() => undefined);
                await drafted.click({ force: true }).catch(() => undefined);
                await page.getByText("From").first().waitFor({ timeout: 4000 }).catch(() => undefined);
                await page.waitForTimeout(400);
              }
            }
            const file = `${ARTIFACTS}/${view.name}-${vp.name}-${theme}.png`;
            await page.screenshot({ path: file, fullPage: false });
            console.log(`  screenshot ${file}`);
          }
        }
      }

      await context.close();
    }
  }
} finally {
  await browser.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.error(failures.join("\n"));
  process.exit(1);
}
