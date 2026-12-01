import type { InsertResearchEvent } from "@shared/schema";
import type { IStorage } from "../storage-types";
import { buildResearchEvent, type ResearchEventProvider } from "./data-layer";

export const PUBLIC_CONTEXT_SOURCES = ["sec", "alfred", "gdelt", "bls", "bea", "cftc"] as const;
export type PublicContextSource = typeof PUBLIC_CONTEXT_SOURCES[number];

export interface PublicContextBackfillInput {
  userId: number;
  start: string;
  end: string;
  sources?: PublicContextSource[];
  symbols?: string[];
  gdeltQuery?: string;
  alfredSeries?: string[];
  cftcMarkets?: string[];
}

export interface PublicContextBackfillReport {
  startIso: string;
  endIso: string;
  attemptedProviders: PublicContextSource[];
  rowsBuilt: number;
  upserted: number;
  sourceCounts: Partial<Record<PublicContextSource, number>>;
  errors: Array<{ provider: PublicContextSource; message: string }>;
  warnings: Array<{ provider: PublicContextSource; message: string }>;
  generatedAt: string;
}

export interface PublicContextFetchResult {
  rows: InsertResearchEvent[];
  warnings: string[];
}

export interface PublicContextClient {
  name: PublicContextSource;
  fetch(input: NormalizedInput): Promise<InsertResearchEvent[] | PublicContextFetchResult>;
}

interface NormalizedInput extends PublicContextBackfillInput {
  startIso: string;
  endIso: string;
  symbols: string[];
  fetchedAt: string;
}

export class PublicContextBackfillError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
    this.name = "PublicContextBackfillError";
  }
}

const ALFRED_DEFAULT_SERIES = ["VIXCLS", "DGS10", "DGS2", "FEDFUNDS", "CPIAUCSL", "UNRATE"];
const SEC_FACTS = new Set([
  "Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "NetIncomeLoss", "Assets", "Liabilities",
  "EarningsPerShareDiluted", "CashAndCashEquivalentsAtCarryingValue",
]);

function asIso(value: string, boundary: "start" | "end"): string {
  const raw = value.trim();
  const expanded = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? `${raw}${boundary === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z"}`
    : raw;
  const date = new Date(expanded);
  if (!Number.isFinite(date.getTime())) throw new PublicContextBackfillError(`Invalid ${boundary} date: ${value}`);
  return date.toISOString();
}

function normalizeList(values: string[] | undefined, upper = false): string[] {
  return Array.from(new Set((values ?? []).map((v) => upper ? v.trim().toUpperCase() : v.trim()).filter(Boolean)));
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new PublicContextBackfillError(`${name} is required for this source.`);
  return value;
}

function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function fetchWithRetry(url: string | URL, init?: RequestInit): Promise<Response> {
  let response: Response | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
    if (response.ok) return response;
    if (![403, 408, 429, 500, 502, 503, 504].includes(response.status) || attempt === 3) break;
    const retryAfterHeader = response.headers.get("retry-after");
    const retryAfterSeconds = Number(retryAfterHeader);
    const retryAfterDate = retryAfterHeader ? new Date(retryAfterHeader).getTime() : Number.NaN;
    const retryAfterMs = Number.isFinite(retryAfterSeconds)
      ? retryAfterSeconds * 1_000
      : Number.isFinite(retryAfterDate) ? retryAfterDate - Date.now() : 0;
    await sleep(Math.min(30_000, Math.max(retryAfterMs, 2_000 * (2 ** attempt))));
  }
  let detail = "";
  try {
    const text = await response?.text();
    if (text) {
      const parsed = JSON.parse(text);
      detail = String(parsed?.error_message ?? parsed?.error?.message ?? parsed?.message ?? "");
    }
  } catch {
    // Non-JSON error pages are intentionally not surfaced; they may contain request metadata.
  }
  const safeDetail = detail.replace(/api[_ -]?key[^,.;]*/gi, "api key [redacted]").replace(/\s+/g, " ").trim().slice(0, 240);
  throw new Error(`${new URL(String(url)).hostname} returned HTTP ${response?.status ?? "unknown"}${safeDetail ? `: ${safeDetail}` : ""}`);
}

async function fetchJson<T>(url: string | URL, init?: RequestInit): Promise<T> {
  const response = await fetchWithRetry(url, init);
  return response.json() as Promise<T>;
}

async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const response = await fetchWithRetry(url, init);
  return response.text();
}

function inWindow(value: string, input: NormalizedInput): boolean {
  return value >= input.startIso && value <= input.endIso;
}

function publicEvent(input: NormalizedInput, args: {
  category: Parameters<typeof buildResearchEvent>[0]["category"];
  provider: ResearchEventProvider;
  subjectKey: string;
  eventTime: string;
  availableAt: string;
  payload: unknown;
  sourceId: string;
  qualityFlags?: string[];
}): InsertResearchEvent {
  return buildResearchEvent({ userId: input.userId, fetchedAt: input.fetchedAt, ...args });
}

export function mapSecSubmissions(input: NormalizedInput, symbol: string, payload: any): InsertResearchEvent[] {
  const recent = payload?.filings?.recent ?? {};
  const forms: unknown[] = recent.form ?? [];
  return forms.flatMap((form, index) => {
    const acceptedRaw = String(recent.acceptanceDateTime?.[index] ?? "");
    const filingDate = String(recent.filingDate?.[index] ?? "");
    const accepted = acceptedRaw ? new Date(acceptedRaw).toISOString() : `${filingDate}T23:59:59.000Z`;
    if (!inWindow(accepted, input)) return [];
    const accession = String(recent.accessionNumber?.[index] ?? `${symbol}-${filingDate}-${index}`);
    const cik = String(payload?.cik ?? "").padStart(10, "0");
    return [publicEvent(input, {
      category: "corporate_filing", provider: "sec", subjectKey: symbol, eventTime: accepted, availableAt: accepted,
      sourceId: accession,
      payload: {
        form: String(form), filingDate, reportDate: recent.reportDate?.[index] ?? null, accession,
        primaryDocument: recent.primaryDocument?.[index] ?? null, cik,
      },
      qualityFlags: acceptedRaw ? undefined : ["filing_date_only"],
    })];
  });
}

export function mapSecCompanyFacts(input: NormalizedInput, symbol: string, payload: any): InsertResearchEvent[] {
  const rows: InsertResearchEvent[] = [];
  for (const [concept, fact] of Object.entries<any>(payload?.facts?.["us-gaap"] ?? {})) {
    if (!SEC_FACTS.has(concept)) continue;
    for (const [unit, values] of Object.entries<any[]>(fact?.units ?? {})) {
      for (const value of values ?? []) {
        if (!value.filed || value.val == null) continue;
        const availableAt = `${value.filed}T23:59:59.000Z`;
        if (!inWindow(availableAt, input)) continue;
        rows.push(publicEvent(input, {
          category: "fundamental_fact", provider: "sec", subjectKey: symbol,
          eventTime: value.end ? `${value.end}T23:59:59.000Z` : availableAt, availableAt,
          sourceId: `${value.accn ?? "unknown"}:${concept}:${value.end ?? value.filed}:${unit}`,
          payload: { concept, label: fact.label ?? concept, unit, value: value.val, periodStart: value.start ?? null,
            periodEnd: value.end ?? null, filed: value.filed, form: value.form ?? null, fiscalYear: value.fy ?? null,
            fiscalPeriod: value.fp ?? null, accession: value.accn ?? null },
          qualityFlags: ["filing_date_only"],
        }));
      }
    }
  }
  return rows.slice(-2_000);
}

export function mapAlfredObservations(input: NormalizedInput, seriesId: string, observations: any[]): InsertResearchEvent[] {
  return observations.flatMap((item) => {
    if (!item.realtime_start || item.value === ".") return [];
    const availableAt = `${item.realtime_start}T23:59:59.000Z`;
    if (!inWindow(availableAt, input)) return [];
    return [publicEvent(input, {
      category: "macro_vintage", provider: "alfred", subjectKey: seriesId,
      eventTime: `${item.date}T00:00:00.000Z`, availableAt,
      sourceId: `${seriesId}:${item.date}:${item.realtime_start}`,
      payload: { seriesId, observationDate: item.date, value: Number(item.value), vintageDate: item.realtime_start,
        realtimeEnd: item.realtime_end ?? null, outputType: "initial_release" },
      qualityFlags: ["daily_vintage_date"],
    })];
  });
}

function parseGdeltDate(value: unknown): string | null {
  const raw = String(value ?? "");
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(raw);
  if (match) return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.000Z`;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function gdeltTimestamp(iso: string): string {
  const digits = iso.replace(/\D/g, "");
  if (digits.length < 14) throw new Error(`Invalid GDELT timestamp: ${iso}`);
  return digits.slice(0, 14);
}

export function mapGdeltArticles(input: NormalizedInput, articles: any[]): InsertResearchEvent[] {
  return articles.flatMap((item) => {
    const seen = parseGdeltDate(item.seendate);
    if (!seen || !inWindow(seen, input)) return [];
    const url = String(item.url ?? "");
    return [publicEvent(input, {
      category: "global_news", provider: "gdelt", subjectKey: "GLOBAL", eventTime: seen, availableAt: seen,
      sourceId: url || `${item.domain ?? "unknown"}:${seen}:${item.title ?? "article"}`,
      payload: { title: item.title ?? null, url: url || null, domain: item.domain ?? null, language: item.language ?? null,
        sourceCountry: item.sourcecountry ?? null, socialImage: item.socialimage ?? null },
    })];
  });
}

function unfoldIcs(text: string): string[] {
  return text.replace(/\r\n[ \t]/g, "").split(/\r?\n/);
}

function zonedDateTimeToIso(raw: string, timeZone: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(raw);
  if (!m) throw new Error(`Invalid calendar datetime: ${raw}`);
  const target = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  let guess = target;
  for (let i = 0; i < 2; i += 1) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(guess)).reduce<Record<string, string>>((acc, part) => { acc[part.type] = part.value; return acc; }, {});
    const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    guess += target - shown;
  }
  return new Date(guess).toISOString();
}

export function parseBlsCalendar(input: NormalizedInput, text: string): InsertResearchEvent[] {
  const events: Record<string, string>[] = [];
  let current: Record<string, string> | null = null;
  for (const line of unfoldIcs(text)) {
    if (line === "BEGIN:VEVENT") current = {};
    else if (line === "END:VEVENT" && current) { events.push(current); current = null; }
    else if (current) { const colon = line.indexOf(":"); if (colon > 0) current[line.slice(0, colon)] = line.slice(colon + 1); }
  }
  return events.flatMap((item) => {
    const dtKey = Object.keys(item).find((key) => key.startsWith("DTSTART"));
    if (!dtKey) return [];
    const zone = /TZID=([^;:]+)/.exec(dtKey)?.[1] ?? "America/New_York";
    const eventTime = zonedDateTimeToIso(item[dtKey], zone === "US-Eastern" ? "America/New_York" : zone);
    if (!inWindow(eventTime, input)) return [];
    return [publicEvent(input, { category: "economic_release", provider: "bls", subjectKey: "US_MACRO",
      eventTime, availableAt: eventTime, sourceId: item.UID ?? `bls:${eventTime}:${item.SUMMARY ?? "release"}`,
      payload: { agency: "BLS", title: item.SUMMARY ?? null, description: item.DESCRIPTION ?? null,
        location: item.LOCATION ?? null, scheduledTimeZone: zone } })];
  });
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#039;|&apos;/g, "'")
    .replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

export function parseBeaSchedule(input: NormalizedInput, html: string): InsertResearchEvent[] {
  const yearMatch = /<h[1-6][^>]*>[^<]*(20\d{2})[^<]*<\/h[1-6]>/i.exec(html);
  const fallbackYear = yearMatch ? +yearMatch[1] : new Date(input.startIso).getUTCFullYear();
  const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  return rows.flatMap((row, index) => {
    const date = /<div[^>]*class="[^"]*release-date[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(row)?.[1];
    const time = /<small[^>]*>([\s\S]*?)<\/small>/i.exec(row)?.[1];
    const title = /<td[^>]*class="[^"]*release-title[^"]*"[^>]*>([\s\S]*?)<\/td>/i.exec(row)?.[1];
    if (!date || !time || !title) return [];
    const parsed = new Date(`${stripHtml(date)} ${fallbackYear} ${stripHtml(time)} GMT-0500`);
    if (!Number.isFinite(parsed.getTime())) return [];
    const local = `${parsed.getFullYear()}${String(parsed.getMonth() + 1).padStart(2, "0")}${String(parsed.getDate()).padStart(2, "0")}T${String(parsed.getHours()).padStart(2, "0")}${String(parsed.getMinutes()).padStart(2, "0")}00`;
    const eventTime = zonedDateTimeToIso(local, "America/New_York");
    if (!inWindow(eventTime, input)) return [];
    const href = /href="([^"]+)"/i.exec(row)?.[1] ?? null;
    return [publicEvent(input, { category: "economic_release", provider: "bea", subjectKey: "US_MACRO",
      eventTime, availableAt: eventTime, sourceId: href ?? `bea:${eventTime}:${index}`,
      payload: { agency: "BEA", title: stripHtml(title), url: href ? new URL(href, "https://www.bea.gov").toString() : null } })];
  });
}

export function mapCftcRows(input: NormalizedInput, rows: any[]): InsertResearchEvent[] {
  return rows.flatMap((item) => {
    const reportDate = String(item.report_date_as_yyyy_mm_dd ?? "").slice(0, 10);
    if (!reportDate) return [];
    const eventTime = `${reportDate}T00:00:00.000Z`;
    // The public dataset identifies the Tuesday report date, not the actual publication timestamp.
    // Holiday delays and CFTC schedule changes make a synthetic Friday timestamp unsafe for replay.
    // Until an official release-calendar timestamp is joined, the first provable availability is ingestion time.
    const availableAt = input.fetchedAt;
    if (!inWindow(availableAt, input)) return [];
    const subject = String(item.commodity_name ?? item.market_and_exchange_names ?? item.cftc_contract_market_code ?? "UNKNOWN").trim();
    const num = (name: string) => item[name] == null ? null : Number(item[name]);
    return [publicEvent(input, { category: "positioning", provider: "cftc", subjectKey: subject,
      eventTime, availableAt, sourceId: String(item.id ?? `${subject}:${reportDate}`), qualityFlags: ["availability_observed_at_ingestion"],
      payload: { market: item.market_and_exchange_names ?? null, commodity: item.commodity_name ?? null, reportDate,
        openInterest: num("open_interest_all"), producerLong: num("prod_merc_positions_long"), producerShort: num("prod_merc_positions_short"),
        swapLong: num("swap_positions_long_all"), swapShort: num("swap__positions_short_all"),
        managedMoneyLong: num("m_money_positions_long_all"), managedMoneyShort: num("m_money_positions_short_all") } })];
  });
}

export function createPublicContextClients(): PublicContextClient[] {
  const headers = () => ({ "User-Agent": process.env.PUBLIC_DATA_USER_AGENT?.trim() || "Mozilla/5.0 (compatible; tradingbot-local/1.0)" });
  return [
    { name: "sec", async fetch(input) {
      const userAgent = requireEnv("SEC_USER_AGENT");
      if (!input.symbols.length) throw new Error("SEC ingestion requires at least one symbol.");
      const secHeaders = { "User-Agent": userAgent, Accept: "application/json" };
      const tickers = await fetchJson<{ data: Array<[number, string, string, string]> }>("https://www.sec.gov/files/company_tickers_exchange.json", { headers: secHeaders });
      const byTicker = new Map((tickers.data ?? []).map((row) => [String(row[2]).toUpperCase(), Number(row[0])]));
      const output: InsertResearchEvent[] = [];
      const warnings: string[] = [];
      for (const symbol of input.symbols) {
        const cik = byTicker.get(symbol);
        if (!cik) { warnings.push(`${symbol}: no SEC ticker/CIK mapping`); continue; }
        const padded = String(cik).padStart(10, "0");
        try {
          const submissions = await fetchJson<any>(`https://data.sec.gov/submissions/CIK${padded}.json`, { headers: secHeaders });
          output.push(...mapSecSubmissions(input, symbol, submissions));
        } catch (error) {
          warnings.push(`${symbol} submissions: ${error instanceof Error ? error.message : String(error)}`);
        }
        await sleep(150);
        try {
          const facts = await fetchJson<any>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${padded}.json`, { headers: secHeaders });
          output.push(...mapSecCompanyFacts(input, symbol, facts));
        } catch (error) {
          // Funds and other non-operating issuers commonly have submissions but no company-facts document.
          warnings.push(`${symbol} company facts: ${error instanceof Error ? error.message : String(error)}`);
        }
        await sleep(150);
      }
      return { rows: output, warnings };
    } },
    { name: "alfred", async fetch(input) {
      const apiKey = requireEnv("FRED_API_KEY");
      const output: InsertResearchEvent[] = [];
      const warnings: string[] = [];
      for (const seriesId of normalizeList(input.alfredSeries?.length ? input.alfredSeries : ALFRED_DEFAULT_SERIES, true)) {
        const url = new URL("https://api.stlouisfed.org/fred/series/observations");
        Object.entries({ series_id: seriesId, api_key: apiKey, file_type: "json", observation_start: input.startIso.slice(0, 10),
          observation_end: input.endIso.slice(0, 10), realtime_start: input.startIso.slice(0, 10), realtime_end: input.endIso.slice(0, 10), output_type: "4" })
          .forEach(([key, value]) => url.searchParams.set(key, value));
        try {
          const json = await fetchJson<any>(url);
          output.push(...mapAlfredObservations(input, seriesId, json.observations ?? []));
        } catch (error) {
          // FRED returns HTTP 400 when a valid series has no vintage in the requested real-time window.
          warnings.push(`${seriesId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return { rows: output, warnings };
    } },
    { name: "gdelt", async fetch(input) {
      const query = input.gdeltQuery?.trim() || "(economy OR inflation OR recession OR markets OR \"interest rates\")";
      const output: InsertResearchEvent[] = [];
      const warnings: string[] = [];
      const seen = new Set<string>();
      const sevenDaysMs = 7 * 86_400_000;
      let windowNumber = 0;
      for (let cursor = new Date(input.startIso).getTime(); cursor <= new Date(input.endIso).getTime(); cursor += sevenDaysMs + 1) {
        if (windowNumber > 0) await sleep(1_500);
        windowNumber += 1;
        const windowEnd = Math.min(new Date(input.endIso).getTime(), cursor + sevenDaysMs);
        const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
        url.searchParams.set("query", query); url.searchParams.set("mode", "ArtList");
        url.searchParams.set("format", "json"); url.searchParams.set("maxrecords", "250");
        url.searchParams.set("startdatetime", gdeltTimestamp(new Date(cursor).toISOString()));
        url.searchParams.set("enddatetime", gdeltTimestamp(new Date(windowEnd).toISOString()));
        try {
          const json = await fetchJson<any>(url);
          for (const row of mapGdeltArticles(input, json.articles ?? [])) {
            const key = row.sourceId ?? `${row.eventTime}:${row.subjectKey}`;
            if (!seen.has(key)) { seen.add(key); output.push(row); }
          }
        } catch (error) {
          warnings.push(`${new Date(cursor).toISOString()}..${new Date(windowEnd).toISOString()}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return { rows: output, warnings };
    } },
    { name: "bls", async fetch(input) { return parseBlsCalendar(input, await fetchText("https://www.bls.gov/schedule/news_release/bls.ics", { headers: headers() })); } },
    { name: "bea", async fetch(input) { return parseBeaSchedule(input, await fetchText("https://www.bea.gov/news/schedule/full", { headers: headers() })); } },
    { name: "cftc", async fetch(input) {
      const markets = normalizeList(input.cftcMarkets, true);
      const escaped = markets.map((market) => market.replace(/'/g, "''"));
      const marketWhere = escaped.length
        ? ` and (${escaped.map((market) => `upper(market_and_exchange_names) like '%${market}%' or upper(commodity_name) like '%${market}%'`).join(" or ")})`
        : "";
      const output: any[] = [];
      const pageSize = 1_000;
      for (let offset = 0; ; offset += pageSize) {
        const url = new URL("https://publicreporting.cftc.gov/resource/72hh-3qpy.json");
        url.searchParams.set("$limit", String(pageSize)); url.searchParams.set("$offset", String(offset));
        url.searchParams.set("$order", "report_date_as_yyyy_mm_dd asc,id asc");
        url.searchParams.set("$where", `report_date_as_yyyy_mm_dd between '${input.startIso.slice(0, 10)}T00:00:00.000' and '${input.endIso.slice(0, 10)}T23:59:59.999'${marketWhere}`);
        const page = await fetchJson<any[]>(url, { headers: headers() });
        output.push(...page);
        if (page.length < pageSize) break;
      }
      return mapCftcRows(input, output);
    } },
  ];
}

export async function backfillPublicContext(
  storage: Pick<IStorage, "upsertResearchEvents">,
  input: PublicContextBackfillInput,
  clients: PublicContextClient[] = createPublicContextClients(),
): Promise<PublicContextBackfillReport> {
  const startIso = asIso(input.start, "start"); const endIso = asIso(input.end, "end");
  if (startIso > endIso) throw new PublicContextBackfillError("start must be before end.");
  const selected = input.sources?.length ? Array.from(new Set(input.sources)) : [...PUBLIC_CONTEXT_SOURCES];
  const normalized: NormalizedInput = { ...input, startIso, endIso, symbols: normalizeList(input.symbols, true), fetchedAt: new Date().toISOString() };
  const report: PublicContextBackfillReport = { startIso, endIso, attemptedProviders: [], rowsBuilt: 0, upserted: 0,
    sourceCounts: {}, errors: [], warnings: [], generatedAt: normalized.fetchedAt };
  const rows: InsertResearchEvent[] = [];
  for (const client of clients) {
    if (!selected.includes(client.name)) continue;
    report.attemptedProviders.push(client.name);
    try {
      const result = await client.fetch(normalized);
      const fetched = Array.isArray(result) ? result : result.rows;
      const warnings = Array.isArray(result) ? [] : result.warnings;
      report.sourceCounts[client.name] = fetched.length;
      rows.push(...fetched);
      report.warnings.push(...warnings.map((message) => ({ provider: client.name, message })));
    } catch (error) { report.errors.push({ provider: client.name, message: error instanceof Error ? error.message : String(error) }); }
  }
  report.rowsBuilt = rows.length;
  if (rows.length) report.upserted = await storage.upsertResearchEvents(input.userId, rows);
  return report;
}
