import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const htmlPath = path.resolve(import.meta.dirname, "index.html");
const html = fs.readFileSync(htmlPath, "utf8");

// Extract pure core block between markers so we test the actual production functions.
const start = html.indexOf("function esc(");
const end = html.indexOf("// ================= SAMPLE DATA");
assert.ok(start > 0 && end > start, "Could not locate core JS block in index.html");
const coreCode = html.slice(start, end);
const ctx = vm.createContext({ Map, Number, String, Math, Set });
vm.runInContext(coreCode, ctx);
const { parseCsv, toNum, detectUsage, detectPayments, computeAudit, bestIdPair } = ctx;

// 1. Zero network / zero external URLs check
const netHits = html.match(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\//gi) || [];
assert.deepEqual(netHits, [], `Unexpected network references found: ${netHits.join(", ")}`);

// 2. CSV parsing edge cases (BOM, CRLF, quoted commas, escaped quotes, blank rows)
const messy = '\uFEFFcustomer_id,amount_paid,note\r\n"acme, inc.","$1,250.50","said ""hi"""\r\n\r\n"beta","(20.00)","refund"\r\n';
const parsed = parseCsv(messy);
assert.equal(parsed.rows.length, 2);
assert.equal(parsed.rows[0].customer_id, "acme, inc.");
assert.equal(toNum(parsed.rows[0].amount_paid), 1250.5);
assert.equal(parsed.rows[0].note, 'said "hi"');
assert.equal(toNum(parsed.rows[1].amount_paid), -20);

// 3. Exact Reel 1 math on sample CSV files (includes multi-row aggregation for u10!)
const usageCsv = fs.readFileSync(path.resolve(import.meta.dirname, "samples/usage.csv"), "utf8");
const payCsv = fs.readFileSync(path.resolve(import.meta.dirname, "samples/payments.csv"), "utf8");
const u = parseCsv(usageCsv);
const p = parseCsv(payCsv);
const du = detectUsage(u.headers);
const dp = detectPayments(p.headers);
assert.equal(du.idCol, "customer_id");
assert.equal(du.costCol, "total_cost");
assert.equal(du.mode, "cost");
assert.equal(dp.idCol, "customer_id");
assert.equal(dp.amtCol, "amount_paid");

const audit = computeAudit(u.rows, p.rows, {
  uIdCol: du.idCol, uMode: "cost", uCostCol: du.costCol,
  uInCol: du.inCol, uOutCol: du.outCol, rateIn: 2.5, rateOut: 10,
  pIdCol: dp.idCol, pAmtCol: dp.amtCol, pCents: false,
});
assert.equal(audit.totalRev, 200);
assert.equal(audit.totalCost, 186);
assert.equal(audit.totalNet, 14);
assert.equal(Math.round(audit.totalMargin), 7);
assert.equal(audit.losing, 1);
assert.equal(audit.usageCount, 11);
assert.equal(audit.topWhale.id, "u10");
assert.equal(Math.round(audit.topWhale.share), 81);
assert.equal(audit.withoutWhale.net, 144);
assert.equal(Math.round(audit.withoutWhale.margin), 80);

// 4. Token-mode check on exact sample files using GPT-4o ($2.50/$10 per 1M)
// u01..u09: 800K in ($2.00) + 200K out ($2.00) = $4.00 each!
// u10: 30M in ($75.00) + 7.5M out ($75.00) = $150.00!
const tokAudit = computeAudit(u.rows, p.rows, {
  uIdCol: "customer_id", uMode: "tokens", uCostCol: "",
  uInCol: "prompt_tokens", uOutCol: "completion_tokens", rateIn: 2.5, rateOut: 10,
  pIdCol: "customer_id", pAmtCol: "amount_paid", pCents: false,
});
assert.equal(tokAudit.totalCost, 186);
assert.equal(tokAudit.totalNet, 14);

// 5. Stripe cents preset + Helicone preset + unmatched free-tier user + case-insensitive join
const heli = parseCsv("user_id,total_cost\nAlice@Co.com,35.00\nfree_user,12.00\n");
const stripe = parseCsv("customer_email,amount_paid_cents\nalice@co.com,2000\nquiet@co.com,2000\n");
const hDet = detectUsage(heli.headers);
const sDet = detectPayments(stripe.headers);
assert.equal(hDet.preset, "Helicone preset");
assert.equal(sDet.preset, "Stripe preset");
assert.equal(sDet.inCents, true);

const edgeAudit = computeAudit(heli.rows, stripe.rows, {
  uIdCol: hDet.idCol, uMode: "cost", uCostCol: hDet.costCol,
  uInCol: "", uOutCol: "", rateIn: 0, rateOut: 0,
  pIdCol: sDet.idCol, pAmtCol: sDet.amtCol, pCents: sDet.inCents,
});
assert.equal(edgeAudit.totalRev, 40);
assert.equal(edgeAudit.totalCost, 47);
assert.equal(edgeAudit.losing, 2); // alice ($20-$35) + free_user ($0-$12)
assert.equal(edgeAudit.usageOnly, 1);
assert.equal(edgeAudit.payOnly, 1);
const free = edgeAudit.accounts.find((x) => x.id === "free_user");
assert.equal(free.marginPct, -Infinity);
assert.equal(free.status, "LOSING");

// 6. Failed/refunded payments are not revenue; ID columns are paired by overlap
const use = parseCsv("request_id,user_id,user_email,total_cost\nr1,app_1,a@x.com,5\nr2,app_2,b@x.com,oops\n");
const chg = parseCsv("id,Amount,Amount Refunded,Currency,Status,Customer ID,Customer Email\nch_1,20.00,5.00,usd,Paid,cus_1,a@x.com\nch_2,20.00,0,usd,Failed,cus_1,a@x.com\nch_3,20.00,20.00,inr,Refunded,cus_2,b@x.com\n");
const ids = bestIdPair(use, chg, "user_id", "Customer ID");
assert.equal(ids.uIdCol, "user_email");
assert.equal(ids.pIdCol, "Customer Email");
assert.equal(ids.matched, 2);
const real = computeAudit(use.rows, chg.rows, {
  uIdCol: ids.uIdCol, uMode: "cost", uCostCol: "total_cost",
  pIdCol: ids.pIdCol, pAmtCol: "Amount", pCents: false,
});
assert.equal(real.totalRev, 15);
assert.equal(real.unpaidRows, 1);
assert.equal(real.unreadable, 1);
assert.equal(real.matched, 2);
assert.equal(real.currencies.join(), "USD,INR");
assert.equal(toNum("USD 20.00"), 20);
assert.equal(toNum("₹1,000"), 1000);

console.log("PASS: all Margin Ledger tool tests passed (zero network refs, CSV edge cases, Reel 1 cost & token math, Helicone/Stripe cents, unmatched accounts).");
