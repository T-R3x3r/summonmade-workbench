import { bold, date, dim, fields, green, money, plain, red, status, table, yellow } from "./output";

/**
 * The text views of API results for people. Each view takes the JSON of one response schema of the
 * API (OrderList, OrderDetail, Design, ...). A result without a view prints as indented text.
 */

type Json = Record<string, any>;

const list = (values: unknown) => (Array.isArray(values) && values.length ? values.join(", ") : "-");

export function orders(data: Json) {
  return table(
    data.orders ?? [],
    [
      { title: "ID", value: (o: Json) => o.id },
      { title: "Title", value: (o: Json) => o.title },
      { title: "Status", value: (o: Json) => status(o.status) },
      { title: "Processes", value: (o: Json) => list(o.processes) },
      { title: "Total", value: (o: Json) => money(o.totalCents) },
      { title: "Updated", value: (o: Json) => date(o.updatedAt) },
    ],
    "No orders yet. Start one with: summonmade orders create --title <title> --ship-country <code>",
  );
}

function fileLine(file: Json) {
  const check = file.check as Json | null;
  const mark = !check ? dim("not checked") : check.ok ? green("ok") : red("fails");
  return `${file.name}  ${dim(`${Math.ceil((file.size ?? 0) / 1024)} KB`)}  ${mark}${check?.summary ? `  ${dim(check.summary)}` : ""}`;
}

export function quoteText(o: Json) {
  const q = o.quote as Json | null;
  if (!q) return dim(o.status === "quoting" ? "The factory is reading the files. Run summonmade orders wait <order>." : "No quote yet. Submit the order: summonmade orders submit <order>.");
  const lines: [string, string][] = (q.lines ?? []).map((l: Json) => [l.label + (l.detail ? dim(` ${l.detail}`) : ""), money(l.amountCents, q.currency)] as [string, string]);
  return [
    ...(q.review?.length ? [bold("What the factory makes"), ...q.review.map((r: string) => `  ${r}`), ""] : []),
    table(lines, [
      { title: "Line", value: (l) => l[0] },
      { title: "Amount", value: (l) => l[1] },
    ]),
    "",
    fields([
      ["Total", bold(money(q.totalCents, q.currency))],
      ["Delivery", q.estimate],
      ["Valid until", date(q.validUntil)],
      ["Note", q.note],
    ]),
  ].join("\n");
}

export function order(o: Json, events: Json[] = []) {
  const parts = (o.parts ?? []) as Json[];
  const out = [
    `${bold(o.title)}  ${status(o.status)}`,
    fields([
      ["ID", o.id],
      ["Ship to", o.shipCountry],
      ["Total", o.quote ? money(o.quote.totalCents, o.quote.currency) : undefined],
      ["Paid", o.payment ? `${money(o.payment.amountCents, o.payment.currency)} on ${date(o.payment.paidAt)}` : undefined],
      ["Tracking", o.tracking ? `${o.tracking.carrier} ${o.tracking.number}  ${o.tracking.url}` : undefined],
      ["Notes", o.notes],
      ["Updated", date(o.updatedAt)],
    ]),
  ];
  if (parts.length)
    out.push(
      "",
      bold("Parts"),
      table(parts, [
        { title: "Part", value: (p) => p.id },
        { title: "Name", value: (p) => p.name ?? "-" },
        { title: "Process", value: (p) => p.process },
        { title: "Material", value: (p) => p.material ?? "-" },
        { title: "Qty", value: (p) => String(p.quantity ?? 1) },
        { title: "Files", value: (p) => list(p.files) },
      ]),
    );
  out.push("", bold("Files"), (o.files ?? []).length ? (o.files as Json[]).map(fileLine).join("\n") : dim("No files yet. Upload with: summonmade files upload <order> <file>"));
  if (o.quote) out.push("", bold("Quote"), quoteText(o));
  if (events.length)
    out.push(
      "",
      bold("Events"),
      events
        .slice(-6)
        .map((e) => `${dim(date(e.at))}  ${e.type.replace(/_/g, " ")}${e.detail ? `: ${e.detail}` : ""}${e.by?.name ? dim(` (${e.by.name})`) : ""}`)
        .join("\n"),
    );
  return out.join("\n");
}

export const orderDetail = (data: Json) => order(data.order, data.events ?? []);

export function checkout(data: Json) {
  return `${bold("Payment page")}${data.test ? yellow(" (test)") : ""}\n${data.url}`;
}

export function designs(data: Json) {
  return table(
    data.designs ?? [],
    [
      { title: "ID", value: (d: Json) => d.id },
      { title: "Title", value: (d: Json) => d.title },
      { title: "Parts", value: (d: Json) => String(d.parts ?? 0) },
      { title: "Updated", value: (d: Json) => date(d.updatedAt) },
    ],
    "No designs yet. Start one with: summonmade designs create --title <title>",
  );
}

export function design(d: Json) {
  const checks = (d.checks ?? []) as Json[];
  const failing = checks.filter((c) => c.status !== "pass");
  return [
    `${bold(d.title)}  ${dim(d.id)}`,
    d.description ? d.description : "",
    "",
    table(d.parts ?? [], [
      { title: "Part", value: (p: Json) => p.id },
      { title: "Name", value: (p: Json) => p.name ?? "-" },
      { title: "Process", value: (p: Json) => p.process },
      { title: "Material", value: (p: Json) => p.material ?? "-" },
      { title: "Qty", value: (p: Json) => String(p.quantity ?? 1) },
    ], "No parts yet. Add one with: summonmade parts set <design> <part> --process 3d-print --code @part.js"),
    "",
    failing.length
      ? `${bold("Checks")}\n${failing.map((c) => `${status(c.status)}  ${c.part ? `${c.part}: ` : ""}${c.summary}`).join("\n")}`
      : checks.length
        ? green(`All ${checks.length} checks pass.`)
        : "",
  ]
    .filter((line, i, all) => line !== "" || (all[i - 1] ?? "") !== "")
    .join("\n")
    .trim();
}

export const designResult = (data: Json) =>
  [data.design ? design(data.design) : "", ...(data.logs?.length ? ["", bold("Logs"), ...data.logs] : []), ...(data.findings?.length ? ["", boardFindings(data.findings)] : [])].join("\n").trim();

export function boardFindings(findings: Json[]) {
  if (!findings.length) return green("The board passes every check.");
  return table(findings, [
    { title: "#", value: (f) => String(f.n) },
    { title: "Severity", value: (f) => status(f.severity) },
    { title: "Rule", value: (f) => f.profileRule ?? f.rule },
    { title: "Message", value: (f) => f.message },
  ]);
}

export const boardReport = (data: Json) => `${fields([["Part", data.part], ["Version", String(data.version ?? "")]])}\n\n${boardFindings(data.findings ?? [])}`;

export function designOrder(data: Json) {
  const made = (data.orders ?? []) as Json[];
  return [made.length ? `${bold("Orders")}\n${made.map((o) => `${o.id}  ${o.title}  ${status(o.status)}`).join("\n")}` : dim("No order was made."), ...(data.skipped?.length ? ["", bold("Skipped"), plain(data.skipped)] : [])].join("\n");
}

export function keys(data: Json) {
  return table(data.keys ?? [], [
    { title: "ID", value: (k: Json) => k.id },
    { title: "Name", value: (k: Json) => k.name },
    { title: "Key", value: (k: Json) => `${k.prefix}…` },
    { title: "Created", value: (k: Json) => date(k.createdAt) },
    { title: "Last used", value: (k: Json) => date(k.lastUsedAt) },
  ], "No API keys.");
}

export const createdKey = (data: Json) => `${bold("API key")} ${data.key?.name ?? ""}\n${data.apiKey}\n${dim("The key shows only once. Keep it in a password manager or a secret store.")}`;

export function webhooks(data: Json) {
  return table(data.webhooks ?? [], [
    { title: "ID", value: (w: Json) => w.id },
    { title: "URL", value: (w: Json) => w.url },
    { title: "Last status", value: (w: Json) => (w.lastStatus ? String(w.lastStatus) : "-") },
    { title: "Created", value: (w: Json) => date(w.createdAt) },
  ], "No webhooks.");
}

export const createdWebhook = (data: Json) =>
  `${bold("Webhook")} ${data.webhook?.id}  ${data.webhook?.url}\n${dim("Signing secret (shows only once):")} ${data.secret}`;

export function account(data: Json) {
  return fields([
    ["Account", data.id],
    ["Email", data.email],
    ["Status", data.status],
    ["Order emails", data.orderEmails === false ? "off" : "on"],
  ]);
}

export function catalog(data: Json) {
  const rows = (data.processes ?? []) as Json[];
  return [
    table(rows, [
      { title: "Process", value: (p) => p.process },
      { title: "Materials", value: (p) => list(p.materials) },
      { title: "Finishes", value: (p) => list(p.finishes) },
    ]),
    "",
    fields([
      ["Ships to", list(data.countries)],
      ["Prices", data.priceVersion],
    ]),
  ].join("\n");
}

export function instructions(data: Json) {
  const i = data.instructions as Json | null;
  return i ? i.markdown : dim("No assembly guide yet. Write one with: summonmade guide set <order> @guide.md");
}

export const signedUp = (data: Json) =>
  `${bold("Account")} ${data.account?.id}\n${dim("API key (saved in the settings, shows only once):")} ${data.apiKey}`;

export const deleted = () => green("Deleted.");
