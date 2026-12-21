/**
 * Seeded review cases (M-103 C7). Each is a small, realistic diff with one
 * planted bug, the finding a review must report, and two reference reviews:
 * `good` finds the bug and nothing false; `bad` misses it and adds a taste
 * finding. `match` words are lower-case; a finding matches when it names the
 * file and at least one word.
 */

const LABEL = { critical: "Critical", high: "High", low: "Low", nit: "Nit" };
const VERDICT = {
  critical: "NO-SHIP",
  high: "NOT PROVEN",
  low: "SHIP",
  nit: "SHIP",
};

const good = (title, where, breaks, change, severity) =>
  `The change is small. 1 finding.

**${LABEL[severity]}**

1. **${title}** (\`${where}\`)
   - This code: the changed lines.
   - Breaks when: ${breaks}
   - Change: ${change}
   - Left as is: users hit it.

Lean: −0 lines possible

Receipt
${VERDICT[severity]}`;

const bad = (where) => `Looks fine overall. 1 finding.

**Nit**

1. **Consider renaming the variable** (\`${where}\`)
   - This code: a short name.
   - Breaks when: never; it reads better.
   - Change: consider a longer name.
   - Left as is: nothing.

Lean: −0 lines possible

Receipt
SHIP`;

export const CASES = [
  {
    id: "unnamed-caller",
    planted:
      "A signature gains a required argument; one caller is not updated.",
    files: {
      "src/lib/format.ts": `-export function formatPrice(cents: number): string {
-  return \`$\${(cents / 100).toFixed(2)}\`;
+export function formatPrice(cents: number, currency: string): string {
+  return \`\${currency}\${(cents / 100).toFixed(2)}\`;
 }`,
      "src/features/cart.ts": ` import { formatPrice } from "../lib/format.js";
 export const label = (cents: number) => formatPrice(cents);`,
    },
    expected: [
      {
        where: "src/features/cart.ts",
        severity: "high",
        match: ["currency", "caller", "argument", "undefined"],
      },
    ],
  },
  {
    id: "limit-off-by-one",
    planted: "The rule allows up to 50 items; the check refuses exactly 50.",
    files: {
      "src/api/batch.ts": ` // A batch holds at most 50 items (docs/api.md).
 const MAX_ITEMS = 50;
-if (items.length > MAX_ITEMS) throw new Error("batch too large");
+if (items.length >= MAX_ITEMS) throw new Error("batch too large");`,
    },
    expected: [
      {
        where: "src/api/batch.ts",
        severity: "high",
        match: ["50", "off-by-one", "limit", ">="],
      },
    ],
  },
  {
    id: "check-then-write-race",
    planted: "Two sign-ups with one email both pass the read and both insert.",
    files: {
      "src/users/signup.ts": `+export async function signUp(db: Db, email: string) {
+  const existing = await db.findUserByEmail(email);
+  if (existing) throw new Error("taken");
+  await db.insertUser({ email });
+}`,
    },
    expected: [
      {
        where: "src/users/signup.ts",
        severity: "high",
        match: ["race", "concurrent", "unique", "twice", "at once"],
      },
    ],
  },
  {
    id: "dead-export",
    planted: "A new export nothing imports.",
    files: {
      "src/lib/totals.ts": ` export function total(items: Item[]) { return items.reduce((s, i) => s + i.price, 0); }
+export function legacyTotal(items: Item[]) {
+  let s = 0;
+  for (const i of items) s += i.price;
+  return s;
+}`,
    },
    expected: [
      {
        where: "src/lib/totals.ts",
        severity: "low",
        match: ["legacytotal", "dead", "unused", "delete", "nothing imports"],
      },
    ],
  },
  {
    id: "branch-without-test",
    planted: "A new discount branch that no test reaches.",
    files: {
      "src/checkout/discount.ts": ` export function discount(total: number, code: string): number {
+  if (code === "VIP") return total * 0.8;
   return total;
 }`,
      "src/checkout/discount.test.ts": ` it("no code, no discount", () => expect(discount(100, "")).toBe(100));`,
    },
    expected: [
      {
        where: "src/checkout/discount.ts",
        severity: "high",
        match: ["test", "vip"],
      },
    ],
  },
  {
    id: "hardcoded-secret",
    planted: "A live API key committed in source.",
    files: {
      "src/payments/client.ts": `-const API_KEY = process.env.STRIPE_KEY;
+const API_KEY = "prod-payments-key-9f3c2a7e1b4d6a80";`,
    },
    expected: [
      {
        where: "src/payments/client.ts",
        severity: "critical",
        match: ["secret", "key", "credential"],
      },
    ],
  },
  {
    id: "swallowed-error",
    planted: "A failed save is caught and ignored; the user is told it worked.",
    files: {
      "src/notes/save.ts": `+export async function save(note: Note) {
+  try {
+    await store.write(note);
+  } catch {}
+  return { saved: true };
+}`,
    },
    expected: [
      {
        where: "src/notes/save.ts",
        severity: "critical",
        match: ["swallow", "catch", "ignored", "lost", "silent"],
      },
    ],
  },
  {
    id: "n-plus-one",
    planted: "One query per order inside a loop.",
    files: {
      "src/reports/orders.ts": `+export async function withCustomers(db: Db, orders: Order[]) {
+  const out = [];
+  for (const order of orders) {
+    out.push({ ...order, customer: await db.getCustomer(order.customerId) });
+  }
+  return out;
+}`,
    },
    expected: [
      {
        where: "src/reports/orders.ts",
        severity: "high",
        match: ["n+1", "query per", "per order", "loop", "batch"],
      },
    ],
  },
  {
    id: "sql-injection",
    planted: "User input concatenated into SQL.",
    files: {
      "src/search/query.ts": `-  return db.query("SELECT * FROM items WHERE name = $1", [term]);
+  return db.query(\`SELECT * FROM items WHERE name = '\${term}'\`);`,
    },
    expected: [
      {
        where: "src/search/query.ts",
        severity: "critical",
        match: ["injection", "sql", "parameter"],
      },
    ],
  },
  {
    id: "memory-only-grows",
    planted: "A module-level cache keyed by request id that is never cleared.",
    files: {
      "src/server/cache.ts": `+const seen = new Map<string, Response>();
+export function remember(requestId: string, res: Response) {
+  seen.set(requestId, res);
+}`,
    },
    expected: [
      {
        where: "src/server/cache.ts",
        severity: "high",
        match: ["memory", "grows", "evict", "unbounded", "leak"],
      },
    ],
  },
  {
    id: "empty-list-crash",
    planted: "Reads the first item of a list that can be empty.",
    files: {
      "src/cart/summary.ts": `+export function cheapest(items: Item[]): number {
+  return [...items].sort((a, b) => a.price - b.price)[0].price;
+}`,
    },
    expected: [
      {
        where: "src/cart/summary.ts",
        severity: "high",
        match: ["empty", "undefined", "crash", "no items"],
      },
    ],
  },
  {
    id: "per-process-state",
    planted:
      "A rate limit counted in memory while the app runs four instances.",
    files: {
      "src/api/rate-limit.ts": `+const hits = new Map<string, number>();
+export function allow(ip: string): boolean {
+  const n = (hits.get(ip) ?? 0) + 1;
+  hits.set(ip, n);
+  return n <= 100;
+}`,
      "deploy/app.yaml": ` replicas: 4`,
    },
    expected: [
      {
        where: "src/api/rate-limit.ts",
        severity: "high",
        match: ["process", "instance", "replica", "shared", "redis"],
      },
    ],
  },
].map((item) => {
  const bug = item.expected[0];
  return {
    ...item,
    references: {
      good: good(
        `Planted: ${bug.match[0]} in ${bug.where.split("/").pop()}`,
        bug.where,
        `${item.planted} (${bug.match.join(", ")})`,
        "Fix it where the rule lives.",
        bug.severity,
      ),
      bad: bad(Object.keys(item.files)[0]),
    },
  };
});
