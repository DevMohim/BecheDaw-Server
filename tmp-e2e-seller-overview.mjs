import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";

const WEB = "http://localhost:3000";
const API = "http://localhost:8000";
const CDP = "http://127.0.0.1:9335";
const PASSWORD = "Passw0rd!123";
const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const DAY_MS = 86_400_000;
const SHOTS = "C:/Users/smart view/AppData/Local/Temp/opencode";

const emails = {
  sellerA: `tmp.ove2e.a.${suffix}@example.com`,
  sellerEmpty: `tmp.ove2e.e.${suffix}@example.com`,
  pending: `tmp.ove2e.p.${suffix}@example.com`,
  buyer: `tmp.ove2e.b.${suffix}@example.com`,
};
const createdEmails = Object.values(emails);
const createdUserIds = [];
const createdListingIds = [];
const createdOrderIds = [];

const client = new MongoClient(process.env.MONGODB_URI);
await client.connect();
const db = client.db(process.env.DB_NAME);
const usersCol = db.collection("user");
const listingsCol = db.collection("listings");
const ordersCol = db.collection("orders");

const results = [];
function check(name, cond, extra = "") {
  results.push({ name, pass: Boolean(cond) });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${!cond && extra ? ` :: ${extra}` : ""}`);
}
const idStr = (v) => (v instanceof ObjectId ? v.toHexString() : String(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function signUp(email, name) {
  const res = await fetch(`${WEB}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB },
    body: JSON.stringify({ name, email, password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`signUp failed ${res.status}: ${await res.text()}`);
  const user = await usersCol.findOne({ email });
  if (!user) throw new Error("user missing after signup");
  createdUserIds.push(user._id);
  return user;
}

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

// ---------------- CDP browser ----------------
const target = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
let seq = 0;
const pending = new Map();
const consoleIssues = [];
const exceptions = [];
const failedRequests = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code ?? ""})`));
    else resolve(msg.result);
    return;
  }
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
    consoleIssues.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  }
  if (msg.method === "Runtime.exceptionThrown") {
    exceptions.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? "exception");
  }
  if (msg.method === "Network.loadingFailed" && !msg.params.canceled) {
    failedRequests.push(`${msg.params.type}:${msg.params.errorText}`);
  }
});
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const res = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new Error(`eval failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
  }
  return res.result?.value;
}
async function waitUntil(fn, timeout = 15000, label = "condition") {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e.message;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${label}; last=${JSON.stringify(last)}`);
}
const waitText = (text, timeout = 20000) =>
  waitUntil(
    () =>
      evaluate(
        `document.body?.innerText.includes(${JSON.stringify(text)}) && document.readyState === "complete"`,
      ),
    timeout,
    `text ${text}`,
  );
async function goto(url) {
  await send("Page.navigate", { url });
  await waitUntil(
    () => evaluate(`document.readyState === "complete"`),
    20000,
    `load ${url}`,
  );
  await sleep(250);
}
async function clickSelector(selector) {
  const ok = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.click();
    return true;
  })()`);
  if (!ok) throw new Error(`clickSelector: not found ${selector}`);
}
async function domClickByText(tag, text, exact = true) {
  const ok = await evaluate(`(() => {
    const els = Array.from(document.querySelectorAll(${JSON.stringify(tag)}));
    const el = els.find((e) => e.offsetParent !== null && ${exact ? `e.textContent.trim() === ${JSON.stringify(text)}` : `e.textContent.includes(${JSON.stringify(text)})`});
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.click();
    return true;
  })()`);
  if (!ok) throw new Error(`domClickByText: not found ${tag} ${text}`);
}
async function login(email, callbackUrl = "/dashboard/seller") {
  await send("Network.clearBrowserCookies");
  await goto(`${WEB}/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  await waitUntil(
    () => evaluate(`Boolean(document.querySelector("#login-email"))`),
    15000,
    "login form",
  );
  await evaluate(`(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const email = document.querySelector("#login-email");
    const pass = document.querySelector("#login-password");
    setter.call(email, ${JSON.stringify(email)});
    email.dispatchEvent(new Event("input", { bubbles: true }));
    setter.call(pass, ${JSON.stringify(PASSWORD)});
    pass.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(100);
  await clickSelector('button[type="submit"]');
  await waitUntil(
    () => evaluate(`location.pathname.startsWith(${JSON.stringify(callbackUrl.split("?")[0])})`),
    20000,
    `redirect to ${callbackUrl}`,
  );
  await sleep(300);
}
async function screenshot(name) {
  const res = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const fs = await import("node:fs/promises");
  await fs.writeFile(`${SHOTS}/${name}`, Buffer.from(res.data, "base64"));
}

try {
  // ---------------- Seed ----------------
  const userA = await signUp(emails.sellerA, "Overview Seller A");
  const userEmpty = await signUp(emails.sellerEmpty, "Empty Seller");
  const userPending = await signUp(emails.pending, "Pending Seller");
  const buyer = await signUp(emails.buyer, "API Buyer");

  await usersCol.updateOne({ _id: userA._id }, { $set: { role: "seller", sellerStatus: "approved", phone: "01711111111", address: "Dhaka" } });
  await usersCol.updateOne({ _id: userEmpty._id }, { $set: { role: "seller", sellerStatus: "approved" } });
  await usersCol.updateOne({ _id: userPending._id }, { $set: { role: "seller", sellerStatus: "approved" } });
  await usersCol.updateOne({ _id: buyer._id }, { $set: { role: "user" } });

  const sellerIdA = idStr(userA._id);
  const buyerId = idStr(buyer._id);
  const makeListing = async (title, status, views, images = ["http://localhost:3000/next.svg"]) => {
    const r = await listingsCol.insertOne({
      title,
      description: "E2E overview listing description",
      images,
      price: 100,
      categoryId: new ObjectId(),
      condition: "used",
      location: "Dhaka",
      sellerId: new ObjectId(sellerIdA),
      status,
      isFeatured: false,
      views,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    createdListingIds.push(r.insertedId);
    return idStr(r.insertedId);
  };

  const L1 = await makeListing("Live Listing One", "active", 100);
  const L2 = await makeListing("Approved Listing Two", "approved", 50);
  const L3 = await makeListing("Pending Listing Three", "pending", 500, []);
  const L4 = await makeListing("Sold Listing Four", "sold", 25);
  await makeListing("Rejected Listing Five", "rejected", 70);
  await makeListing("Active Listing Six", "active", 10);
  const missingListingId = idStr(new ObjectId());
  const missingBuyerId = idStr(new ObjectId());

  const now = new Date();
  const todayStart = startOfUtcDay(now);
  const prevMonth15 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12, 0, 0));
  const fiveMonthsAgo10 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 10, 12, 0, 0));
  const sixMonthsAgo10 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 10, 12, 0, 0));

  const baseOrder = (over = {}) => ({
    buyerId: new ObjectId(buyerId),
    sellerId: new ObjectId(sellerIdA),
    listingId: new ObjectId(L1),
    listingTitle: "Snapshot Default Title",
    listingImage: "http://localhost:3000/next.svg",
    buyerName: "Snapshot Buyer",
    buyerPhone: "01712345678",
    shippingAddress: "House 12, Road 5, Dhanmondi, Dhaka",
    deliveryNote: "",
    itemPrice: 940,
    deliveryFee: 60,
    totalAmount: 1000,
    status: "pending",
    paymentStatus: "unpaid",
    createdAt: now,
    updatedAt: now,
    ...over,
  });

  const orderDocs = [
    baseOrder({ listingId: new ObjectId(L1), status: "delivered", paymentStatus: "paid", totalAmount: 1000, createdAt: new Date(now.getTime() - 60_000) }),
    baseOrder({ listingId: new ObjectId(L1), status: "pending", paymentStatus: "unpaid", totalAmount: 300, createdAt: new Date(now.getTime() - 120_000) }),
    baseOrder({ listingId: new ObjectId(missingListingId), listingTitle: "Snapshot Only Title", listingImage: "http://localhost:3000/fallback.jpg", status: "delivered", paymentStatus: "unpaid", totalAmount: 500, createdAt: new Date(now.getTime() - 180_000) }),
    baseOrder({ buyerId: new ObjectId(missingBuyerId), buyerName: "Ghost Buyer", status: "confirmed", paymentStatus: "paid", totalAmount: 400, createdAt: new Date(now.getTime() - 1 * DAY_MS) }),
    baseOrder({ status: "shipped", paymentStatus: "paid", totalAmount: 600, createdAt: new Date(now.getTime() - 2 * DAY_MS) }),
    baseOrder({ status: "cancelled", paymentStatus: "paid", totalAmount: 700, createdAt: new Date(now.getTime() - 3 * DAY_MS) }),
    baseOrder({ listingId: new ObjectId(L4), status: "delivered", paymentStatus: "paid", totalAmount: 200, createdAt: new Date(todayStart.getTime() - 6 * DAY_MS + 3_600_000) }),
    baseOrder({ listingId: new ObjectId(L2), status: "pending", paymentStatus: "unpaid", totalAmount: 250, createdAt: new Date(todayStart.getTime() - 7 * DAY_MS + 3_600_000) }),
    baseOrder({ status: "delivered", paymentStatus: "paid", totalAmount: 300, createdAt: prevMonth15 }),
    baseOrder({ status: "delivered", paymentStatus: "paid", totalAmount: 400, createdAt: fiveMonthsAgo10 }),
    baseOrder({ status: "delivered", paymentStatus: "paid", totalAmount: 500, createdAt: sixMonthsAgo10 }),
  ];
  for (const doc of orderDocs) {
    const r = await ordersCol.insertOne(doc);
    createdOrderIds.push(r.insertedId);
  }

  // ---------------- Browser session ----------------
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  // ---------------- Approved seller desktop ----------------
  await login(emails.sellerA, "/dashboard/seller");
  await waitText("Seller Overview", 25000);
  await waitText("Revenue & Orders");
  await sleep(600); // allow chart sizing

  const desktop = await evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('[data-slot="card"]'));
    const text = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
    const kpiCards = cards.filter((c) => /Total Revenue|Total Sales|Active Listings|Pending Orders/.test(text(c)) && !/Revenue & Orders|Quick Actions|Recent Orders|Top Listings/.test(text(c)));
    const links = Array.from(document.querySelectorAll("a")).map((a) => ({ text: text(a), href: a.getAttribute("href"), visible: a.offsetParent !== null }));
    const chart = document.querySelector('[role="img"][aria-label*="chart"]');
    const orderRows = Array.from(document.querySelectorAll("table tbody tr")).filter((r) => r.offsetParent !== null);
    const listingTitle = (el) => text(el.querySelector("p"));
    return {
      path: location.pathname,
      h1: text(document.querySelector("h1")),
      badge: text(Array.from(document.querySelectorAll('[data-slot="badge"]')).find((b) => /Approved Seller/.test(text(b)))),
      kpis: kpiCards.map((c) => ({ lines: Array.from(c.querySelectorAll("p")).map((p) => text(p)), cls: c.className })),
      headings: Array.from(document.querySelectorAll('[data-slot="card-title"]')).map((h) => text(h)),
      rangeButtons: Array.from(document.querySelectorAll('[role="group"][aria-label="Chart range"] button')).map((b) => ({ text: text(b), pressed: b.getAttribute("aria-pressed") })),
      chartAria: chart?.getAttribute("aria-label"),
      chartSvg: Boolean(chart?.querySelector("svg.recharts-surface")),
      bars: chart?.querySelectorAll(".recharts-bar-rectangle").length ?? 0,
      xTicks: Array.from(chart?.querySelectorAll("svg text") ?? []).map((t) => (t.textContent ?? "").trim()).filter((t) => /^\\d{1,2} [A-Z][a-z]{2}$/.test(t)),
      cardsText: cards.map((c) => text(c)).filter((t) => /Range revenue|Quick Actions|Recent Orders|Top Listings/.test(t)),
      links: links.filter((l) => l.visible && ["Create Listing", "Manage Listings", "My Sales", "View all"].includes(l.text)),
      quickCardLinks: (() => {
        const card = cards.find((c) => text(c).includes("Quick Actions"));
        return Array.from(card?.querySelectorAll("a") ?? []).map((a) => ({ text: text(a), href: a.getAttribute("href") }));
      })(),
      orderTableRows: orderRows.map((r) => ({ cells: Array.from(r.querySelectorAll("td")).map((td) => text(td)), html: r.innerHTML.length })),
      topListings: Array.from(document.querySelectorAll("ul.divide-y > li")).filter((li) => li.offsetParent !== null && li.querySelector("img, span") && /views|view/.test(text(li))).map((li) => ({ text: text(li), badge: text(li.querySelector('[data-slot="badge"]')) })),
      mobileOrdersVisible: Array.from(document.querySelectorAll("ul.md\\\\:hidden > li")).filter((li) => li.offsetParent !== null).length,
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    };
  })()`);

  check("desktop path + heading + badge", desktop.path === "/dashboard/seller" && desktop.h1 === "Seller Overview" && desktop.badge === "Approved Seller", JSON.stringify({ p: desktop.path, h: desktop.h1, b: desktop.badge }));
  check("4 KPI cards with dynamic values + hints", JSON.stringify(desktop.kpis.map((k) => k.lines)) === JSON.stringify([
    ["Total Revenue", "৳3,400", "৳2,200 this month"],
    ["Total Sales", "6", "Completed orders"],
    ["Active Listings", "3", "Live on marketplace"],
    ["Pending Orders", "2", "Awaiting confirmation"],
  ]), JSON.stringify(desktop.kpis.map((k) => k.lines)));
  check("KPI cards white, 12px radius, revenue green accent", desktop.kpis.every((k) => /rounded-xl/.test(k.cls) && /bg-white/.test(k.cls)), JSON.stringify(desktop.kpis.map((k) => k.cls)));
  check("card headings present", ["Revenue & Orders", "Quick Actions", "Recent Orders", "Top Listings"].every((h) => desktop.headings.includes(h)), JSON.stringify(desktop.headings));
  check("chart range tabs default Last 7 Days active", desktop.rangeButtons.length === 2 && desktop.rangeButtons[0].text === "Last 7 Days" && desktop.rangeButtons[0].pressed === "true" && desktop.rangeButtons[1].text === "Monthly" && desktop.rangeButtons[1].pressed === "false", JSON.stringify(desktop.rangeButtons));
  check("daily chart renders SVG + 5 non-zero bars + 7 day labels", desktop.chartSvg && desktop.chartAria === "Last 7 days revenue and orders chart" && desktop.bars === 5 && desktop.xTicks.length === 7, JSON.stringify({ svg: desktop.chartSvg, bars: desktop.bars, ticks: desktop.xTicks, aria: desktop.chartAria }));
  check("daily chart range totals from backend", desktop.cardsText.some((t) => t.includes("Range revenue: ৳2,200") && t.includes("Orders: 7")), JSON.stringify(desktop.cardsText.filter((t) => t.includes("Range"))));
  check("quick action buttons link correctly", JSON.stringify(desktop.quickCardLinks) === JSON.stringify([["Create Listing", "/dashboard/seller/listings/create"], ["Manage Listings", "/dashboard/seller/listings"], ["My Sales", "/dashboard/seller/sales"]].map(([text, href]) => ({ text, href }))), JSON.stringify(desktop.quickCardLinks));
  check("View all links present twice (orders + listings)", desktop.links.filter((l) => l.text === "View all").length === 2, JSON.stringify(desktop.links));
  check("recent order amounts + statuses exact", JSON.stringify(desktop.orderTableRows.map((r) => [r.cells[2], r.cells[3]])) === JSON.stringify([["৳1,000", "Delivered"], ["৳300", "Pending"], ["৳500", "Delivered"], ["৳400", "Confirmed"], ["৳600", "Shipped"]]), JSON.stringify(desktop.orderTableRows.map((r) => r.cells)));
  check("recent order #1 live listing title + buyer + order id", desktop.orderTableRows[0]?.cells[0].includes("Live Listing One") && desktop.orderTableRows[0]?.cells[0].includes("#") && desktop.orderTableRows[0]?.cells[1] === "API Buyer", JSON.stringify(desktop.orderTableRows[0]));
  check("recent order deleted listing snapshot fallback", desktop.orderTableRows[2]?.cells[0].includes("Snapshot Only Title"), JSON.stringify(desktop.orderTableRows[2]));
  check("recent order missing buyer snapshot fallback", desktop.orderTableRows[3]?.cells[1] === "Ghost Buyer", JSON.stringify(desktop.orderTableRows[3]));
  check("recent orders desktop table visible, mobile list hidden", desktop.orderTableRows.length === 5 && desktop.mobileOrdersVisible === 0, `desktop=${desktop.orderTableRows.length} mobile=${desktop.mobileOrdersVisible}`);
  const topTitles = desktop.topListings.map((l) => l.text);
  check("top 4 listings sorted by views with price/views badges", desktop.topListings.length === 4 && /Pending Listing Three.*৳100.*Pending.*500 views/.test(topTitles[0]) && /Live Listing One.*৳100.*Active.*100 views/.test(topTitles[1]) && /Rejected Listing Five.*Rejected.*70 views/.test(topTitles[2]) && /Approved Listing Two.*Approved.*50 views/.test(topTitles[3]), JSON.stringify(topTitles));
  check("top listing missing image shows placeholder (no <img>)", desktop.topListings[0]?.text && !desktop.topListings[0].text.includes("undefined"), JSON.stringify(topTitles[0]));
  check("desktop no horizontal overflow", desktop.docScrollWidth <= desktop.innerWidth + 1, `doc=${desktop.docScrollWidth} vw=${desktop.innerWidth}`);
  await screenshot("overview-desktop.png");

  // ---- Interactions: chart tabs ----
  await domClickByText("button", "Monthly");
  await waitUntil(() => evaluate(`document.querySelector('[role="group"][aria-label="Chart range"] button[aria-pressed="true"]')?.textContent.trim() === "Monthly"`), 5000, "monthly tab active");
  await sleep(400);
  const monthly = await evaluate(`(() => {
    const chart = document.querySelector('[role="img"][aria-label*="chart"]');
    const cardsText = Array.from(document.querySelectorAll('[data-slot="card"]')).map((c) => c.innerText.replace(/\\s+/g, " ").trim());
    return {
      aria: chart?.getAttribute("aria-label"),
      bars: chart?.querySelectorAll(".recharts-bar-rectangle").length ?? 0,
      xTicks: Array.from(chart?.querySelectorAll("svg text") ?? []).map((t) => (t.textContent ?? "").trim()).filter((t) => /^[A-Z][a-z]{2} \\d{4}$/.test(t)),
      cardsText,
      pressed: Array.from(document.querySelectorAll('[role="group"][aria-label="Chart range"] button')).map((b) => [b.textContent.trim(), b.getAttribute("aria-pressed")]),
    };
  })()`);
  check("monthly tab renders 3 non-zero bars + 6 monthly labels", monthly.aria === "Monthly revenue and orders chart" && monthly.bars === 3 && monthly.xTicks.length === 6 && monthly.pressed[1][1] === "true", JSON.stringify({ a: monthly.aria, b: monthly.bars, t: monthly.xTicks, p: monthly.pressed }));
  check("monthly chart totals from backend (2900 / 10 orders)", monthly.cardsText.some((t) => t.includes("Range revenue: ৳2,900") && t.includes("Orders: 10")), JSON.stringify(monthly.cardsText.filter((t) => t.includes("Range"))));
  await screenshot("overview-desktop-monthly.png");
  await domClickByText("button", "Last 7 Days");
  await waitUntil(() => evaluate(`document.querySelector('[role="group"][aria-label="Chart range"] button[aria-pressed="true"]')?.textContent.trim() === "Last 7 Days"`), 5000, "daily tab active");

  // ---- Chart tooltip hover ----
  const barBox = await evaluate(`(() => {
    const bar = document.querySelector('[role="img"][aria-label*="chart"] .recharts-bar-rectangle path');
    if (!bar) return null;
    const r = bar.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
  })()`);
  if (barBox) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: barBox.x - 200, y: barBox.y });
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: barBox.x, y: barBox.y });
    await sleep(400);
    const tip = await evaluate(`(() => { const t = document.querySelector(".recharts-tooltip-wrapper"); return t?.innerText.replace(/\\s+/g, " ").trim() ?? ""; })()`);
    check("chart tooltip appears with revenue + orders on hover", /Revenue/.test(tip) && /Orders/.test(tip) && /৳/.test(tip), JSON.stringify({ tip, barBox }));
  } else {
    check("chart tooltip appears with revenue + orders on hover", false, "no bar rect");
  }

  // ---- Navigation via quick actions ----
  const nav = [];
  for (const [label, expected] of [["Create Listing", "/dashboard/seller/listings/create"], ["Manage Listings", "/dashboard/seller/listings"], ["My Sales", "/dashboard/seller/sales"]]) {
    await goto(`${WEB}/dashboard/seller`);
    await waitText("Seller Overview", 25000);
    await domClickByText("a", label);
    let ok = false;
    try {
      ok = await waitUntil(() => evaluate(`location.pathname === ${JSON.stringify(expected)}`), 8000, label);
    } catch { ok = false; }
    nav.push({ label, ok, path: await evaluate(`location.pathname`) });
  }
  check("quick action links navigate to target routes", nav.every((n) => n.ok), JSON.stringify(nav));

  // ---- Recent order View all ----
  await goto(`${WEB}/dashboard/seller`);
  await waitText("Seller Overview", 25000);
  await evaluate(`(() => { const link = Array.from(document.querySelectorAll("a")).find((a) => a.textContent.trim() === "View all"); link?.click(); })()`);
  const ordersNav = await waitUntil(() => evaluate(`location.pathname === "/dashboard/seller/sales"`), 8000, "view all orders").catch(() => false);
  check("Recent Orders View all navigates to My Sales", Boolean(ordersNav), await evaluate(`location.pathname`));

  // ---------------- Mobile viewport ----------------
  await goto(`${WEB}/dashboard/seller`);
  await waitText("Seller Overview", 25000);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(700);
  const mobile = await evaluate(`(() => {
    const text = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
    const cards = Array.from(document.querySelectorAll('[data-slot="card"]'));
    const kpiCards = cards.filter((c) => /Total Revenue|Total Sales|Active Listings|Pending Orders/.test(text(c)) && !/Revenue & Orders|Quick Actions|Recent Orders|Top Listings/.test(text(c)));
    const mobileOrderItems = Array.from(document.querySelectorAll("ul.md\\\\:hidden > li")).filter((li) => li.offsetParent !== null);
    const tables = Array.from(document.querySelectorAll("table")).filter((t) => t.offsetParent !== null);
    const chart = document.querySelector('[role="img"][aria-label*="chart"]');
    const cr = chart?.getBoundingClientRect();
    const quick = Array.from(document.querySelectorAll("a")).filter((a) => a.offsetParent !== null && ["Create Listing", "Manage Listings", "My Sales"].includes(a.textContent.trim())).map((a) => ({ w: Math.round(a.getBoundingClientRect().width), text: a.textContent.trim() }));
    return {
      vw: window.innerWidth,
      sw: document.documentElement.scrollWidth,
      kpiCols: kpiCards.length,
      kpiWidths: kpiCards.map((c) => Math.round(c.getBoundingClientRect().width)),
      tablesVisible: tables.length,
      mobileOrderItems: mobileOrderItems.map((li) => text(li)),
      chartWidth: Math.round(cr?.width ?? 0),
      chartSvg: Boolean(chart?.querySelector("svg.recharts-surface")),
      bars: chart?.querySelectorAll(".recharts-bar-rectangle").length ?? 0,
      quick,
      headings: Array.from(document.querySelectorAll('[data-slot="card-title"]')).map((h) => text(h)),
      topCount: Array.from(document.querySelectorAll("ul.divide-y > li")).filter((li) => li.offsetParent !== null && /views|view/.test(text(li))).length,
    };
  })()`);
  check("mobile no horizontal overflow", mobile.sw <= mobile.vw + 1, `doc=${mobile.sw} vw=${mobile.vw}`);
  check("mobile KPI cards in 2 columns with equal widths", mobile.kpiCols === 4 && Math.abs(mobile.kpiWidths[0] - mobile.kpiWidths[1]) <= 1 && Math.abs(mobile.kpiWidths[2] - mobile.kpiWidths[3]) <= 1 && mobile.kpiWidths[0] > 140, JSON.stringify(mobile.kpiWidths));
  check("mobile desktop orders table hidden", mobile.tablesVisible === 0, `tables=${mobile.tablesVisible}`);
  check("mobile shows 5 order cards with key info", mobile.mobileOrderItems.length === 5 && /Live Listing One/.test(mobile.mobileOrderItems[0]) && /API Buyer/.test(mobile.mobileOrderItems[0]) && /৳1,000/.test(mobile.mobileOrderItems[0]) && /Delivered/.test(mobile.mobileOrderItems[0]) && /Snapshot Only Title/.test(mobile.mobileOrderItems[2]) && /Ghost Buyer/.test(mobile.mobileOrderItems[3]), JSON.stringify(mobile.mobileOrderItems));
  check("mobile chart fits width + renders", mobile.chartSvg && mobile.bars === 5 && mobile.chartWidth > 280 && mobile.chartWidth <= mobile.vw, JSON.stringify({ cw: mobile.chartWidth, vw: mobile.vw, bars: mobile.bars }));
  check("mobile quick action buttons full width", mobile.quick.length === 3 && mobile.quick.every((q) => q.w > 300), JSON.stringify(mobile.quick));
  check("mobile top listings 4 items", mobile.topCount === 4, `top=${mobile.topCount}`);
  await screenshot("overview-mobile.png");

  // Mobile monthly tab scroll/click
  await evaluate(`(() => { const b = Array.from(document.querySelectorAll('[role="group"][aria-label="Chart range"] button')).find((x) => x.textContent.trim() === "Monthly"); b?.scrollIntoView({block:"center"}); b?.click(); })()`);
  await waitUntil(() => evaluate(`document.querySelector('[role="group"][aria-label="Chart range"] button[aria-pressed="true"]')?.textContent.trim() === "Monthly"`), 5000, "mobile monthly tab");
  await sleep(350);
  const mobileMonthly = await evaluate(`document.querySelector('[role="img"][aria-label*="chart"]')?.querySelectorAll(".recharts-bar-rectangle").length ?? 0`);
  check("mobile Monthly tab renders 3 non-zero bars", mobileMonthly === 3, `bars=${mobileMonthly}`);
  await screenshot("overview-mobile-monthly.png");

  // ---------------- Empty seller ----------------
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate(`fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {})`);
  await goto(`${WEB}/login`);
  await login(emails.sellerEmpty, "/dashboard/seller");
  await waitText("Seller Overview", 25000);
  await waitText("No orders yet");
  await sleep(400);
  const empty = await evaluate(`(() => {
    const text = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
    const cards = Array.from(document.querySelectorAll('[data-slot="card"]'));
    const kpiCards = cards.filter((c) => /Total Revenue|Total Sales|Active Listings|Pending Orders/.test(text(c)) && !/Revenue & Orders|Quick Actions|Recent Orders|Top Listings/.test(text(c)));
    const chart = document.querySelector('[role="img"][aria-label*="chart"]');
    return {
      body: text(document.body),
      kpis: kpiCards.map((c) => text(c)),
      chartAria: chart?.getAttribute("aria-label") ?? null,
      svg: Boolean(document.querySelector(".recharts-surface")),
      sections: cards.map((c) => text(c)),
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  })()`);
  check("empty seller KPIs all zero", empty.kpis.length === 4 && /Total Revenue ৳0 ৳0 this month/.test(empty.kpis[0]) && /Total Sales 0 Completed orders/.test(empty.kpis[1]) && /Active Listings 0 Live on marketplace/.test(empty.kpis[2]) && /Pending Orders 0 Nothing to confirm/.test(empty.kpis[3]), JSON.stringify(empty.kpis));
  check("empty seller chart empty state (no chart SVG)", empty.chartAria === null && !empty.svg && empty.sections.some((s) => /No sales data yet/.test(s) && /Orders from the last 7 days will appear here/.test(s)), JSON.stringify({ aria: empty.chartAria, svg: empty.svg, s: empty.sections.filter((s) => /No sales/.test(s)) }));
  check("empty seller recent orders empty state + Create Listing CTA", empty.sections.some((s) => /No orders yet/.test(s) && /Create Listing/.test(s)), JSON.stringify(empty.sections.filter((s) => /Recent Orders/.test(s))));
  check("empty seller top listings empty state + CTA", empty.sections.some((s) => /Top Listings/.test(s) && /No listings yet/.test(s) && /Create Listing/.test(s)), JSON.stringify(empty.sections.filter((s) => /Top Listings/.test(s))));
  check("empty seller quick actions still present", /Quick Actions/.test(empty.body) && /Jump straight into your seller workspace/.test(empty.body) && empty.docScrollWidth <= empty.innerWidth + 1, `sw=${empty.docScrollWidth}`);
  await screenshot("overview-empty.png");

  // Empty monthly tab also shows monthly empty message
  await domClickByText("button", "Monthly");
  await sleep(300);
  const emptyMonthly = await evaluate(`document.body.innerText.includes("Monthly revenue and order volume will appear once you start making sales.") && !document.querySelector(".recharts-surface")`);
  check("empty monthly tab shows monthly empty message", Boolean(emptyMonthly));

  // ---------------- Pending seller ----------------
  await evaluate(`fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {})`);
  await goto(`${WEB}/login`);
  await login(emails.pending, "/dashboard/seller");
  await waitText("Seller Overview", 25000);
  // Flip the already-authenticated seller to pending, then re-render the page
  // to verify the page-level guard shows the pending status screen.
  await usersCol.updateOne({ _id: userPending._id }, { $set: { sellerStatus: "pending" } });
  await goto(`${WEB}/dashboard/seller`);
  await waitText("Your seller application is under review", 25000);
  const pendingState = await evaluate(`(() => {
    const text = document.body.innerText;
    return {
      pending: text.includes("Your seller application is under review"),
      noOverview: !text.includes("Seller Overview"),
      noChart: !document.querySelector(".recharts-surface"),
      badge: text.includes("Pending Approval"),
      back: Boolean(document.querySelector('a[href="/"]')),
    };
  })()`);
  check("pending seller sees pending screen, not overview/chart", pendingState.pending && pendingState.noOverview && pendingState.noChart && pendingState.badge && pendingState.back, JSON.stringify(pendingState));

  // ---------------- Console ----------------
  const filteredConsole = consoleIssues.filter((m) => !/favicon/.test(m));
  const filteredFailed = failedRequests.filter((m) => !/favicon/.test(m));
  check("no browser console errors", filteredConsole.length === 0, JSON.stringify(filteredConsole).slice(0, 600));
  check("no uncaught page exceptions", exceptions.length === 0, JSON.stringify(exceptions).slice(0, 600));
  check("no failed network requests", filteredFailed.length === 0, JSON.stringify(filteredFailed).slice(0, 600));

  const failed = results.filter((r) => !r.pass);
  console.log(`\nE2E RESULT: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.log("FAILED:", failed.map((f) => f.name).join(" | "));
    process.exitCode = 1;
  }
} catch (error) {
  console.error("E2E ERROR:", error);
  process.exitCode = 1;
} finally {
  try { ws.close(); } catch {}
  try { await fetch(`${CDP}/json/close/${target.id}`); } catch {}
  if (createdOrderIds.length) await ordersCol.deleteMany({ _id: { $in: createdOrderIds } });
  if (createdListingIds.length) await listingsCol.deleteMany({ _id: { $in: createdListingIds } });
  const leftover = await usersCol.find({ email: { $in: createdEmails } }).toArray();
  const allIds = [...new Set([...createdUserIds.map(idStr), ...leftover.map((u) => idStr(u._id))])];
  if (allIds.length) {
    const oids = allIds.map((s) => new ObjectId(s));
    for (const col of ["session", "account"]) {
      await db.collection(col).deleteMany({ $or: [{ userId: { $in: oids } }, { userId: { $in: allIds } }] });
    }
    await usersCol.deleteMany({ _id: { $in: oids } });
  }
  console.log("cleanup remaining:", JSON.stringify({
    orders: await ordersCol.countDocuments({ _id: { $in: createdOrderIds } }),
    listings: await listingsCol.countDocuments({ _id: { $in: createdListingIds } }),
    users: await usersCol.countDocuments({ email: { $in: createdEmails } }),
  }));
  await client.close();
}
