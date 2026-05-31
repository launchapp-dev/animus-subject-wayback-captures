import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-wayback-captures";
const VERSION = "0.1.0";
const SUBJECT_KIND = "wayback.capture";
const DEFAULT_API_URL = "https://web.archive.org/cdx/search/cdx";
const DEFAULT_WEB_URL = "https://web.archive.org";
const DEFAULT_TARGET_URL = "example.com";
const DEFAULT_STATUS_CODE = "200";
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const CDX_FIELDS = ["urlkey", "timestamp", "original", "mimetype", "statuscode", "digest", "length"] as const;

interface Config {
  apiUrl: string;
  webUrl: string;
  targetUrl: string;
  matchType?: string;
  from?: string;
  to?: string;
  statusCode?: string;
  mimeType?: string;
  query?: string;
  collapseDigest: boolean;
  limit: number;
}

interface CdxCapture {
  urlkey: string;
  timestamp: string;
  original: string;
  mimetype?: string;
  statuscode?: string;
  digest?: string;
  length?: string;
}

interface CdxResponse {
  captures: CdxCapture[];
  header: string[];
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (!raw) return fallback;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

function readOptionalFilter(raw: string | undefined, fallback?: string): string | undefined {
  const value = raw ?? fallback;
  if (!value) return undefined;
  return ["*", "all", "any", "none"].includes(value.toLowerCase()) ? undefined : value;
}

function readConfig(): Config {
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("WAYBACK_CDX_API_URL"), DEFAULT_API_URL),
    webUrl: normalizeBaseUrl(optionalEnv("WAYBACK_WEB_URL"), DEFAULT_WEB_URL),
    targetUrl: optionalEnv("WAYBACK_TARGET_URL") ?? DEFAULT_TARGET_URL,
    matchType: optionalEnv("WAYBACK_MATCH_TYPE"),
    from: optionalEnv("WAYBACK_FROM"),
    to: optionalEnv("WAYBACK_TO"),
    statusCode: readOptionalFilter(optionalEnv("WAYBACK_STATUS_CODE"), DEFAULT_STATUS_CODE),
    mimeType: readOptionalFilter(optionalEnv("WAYBACK_MIME_TYPE")),
    query: optionalEnv("WAYBACK_QUERY"),
    collapseDigest: readBoolean(optionalEnv("WAYBACK_COLLAPSE_DIGEST"), true),
    limit: readPositiveInt(optionalEnv("WAYBACK_LIMIT"), DEFAULT_LIMIT, MAX_LIMIT),
  };
}

function normalized(value: string | number | undefined | null, maxLength = 80): string | undefined {
  const label = String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return label ? label.slice(0, maxLength).replace(/-+$/g, "") : undefined;
}

function cdxTimestampToIso(timestamp: string | null | undefined, fallback = "1970-01-01T00:00:00.000Z"): string {
  if (!timestamp || !/^\d{14}$/.test(timestamp)) return fallback;
  const isoLike = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}Z`;
  const millis = Date.parse(isoLike);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : fallback;
}

function hostFromUrl(value: string): string | undefined {
  try {
    return new URL(value).hostname;
  } catch {
    return undefined;
  }
}

function statusClass(statusCode: string | undefined): string {
  if (!statusCode || !/^\d{3}$/.test(statusCode)) return "unknown";
  return `${statusCode[0]}xx`;
}

function nativeStatus(capture: CdxCapture): string {
  return statusClass(capture.statuscode);
}

function statusFromCapture(_capture: CdxCapture): SubjectStatus {
  return "done";
}

function priorityFromCapture(capture: CdxCapture): number {
  const native = nativeStatus(capture);
  if (native === "5xx") return 4;
  if (native === "4xx") return 3;
  return 2;
}

function encodeIdPart(value: string | undefined): string {
  const normalized = (value ?? "").trim() || "unknown";
  return encodeURIComponent(normalized);
}

function decodeOptionalIdPart(value: string | undefined): string | undefined {
  const decoded = decodeURIComponent(value ?? "").trim();
  return decoded && decoded !== "unknown" ? decoded : undefined;
}

function captureSubjectId(capture: CdxCapture): string {
  const timestamp = capture.timestamp.trim();
  const original = capture.original.trim();
  if (!timestamp || !original) throw new Error("Wayback capture timestamp and original URL are required");
  return [
    SUBJECT_KIND,
    timestamp,
    encodeIdPart(capture.statuscode),
    encodeIdPart(capture.mimetype),
    encodeIdPart(capture.digest),
    encodeIdPart(capture.length),
    encodeIdPart(capture.urlkey),
    encodeURIComponent(original),
  ].join(":");
}

function parseCaptureSubjectId(id: string): CdxCapture {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const parts = raw.split(":");
  if (parts.length >= 7) {
    const timestamp = parts[0]?.trim() ?? "";
    const original = decodeURIComponent(parts.slice(6).join(":")).trim();
    if (!timestamp || !original) throw new Error(`expected id '${SUBJECT_KIND}:<timestamp>:<status>:<mime>:<digest>:<length>:<urlkey>:<original-url>', got '${id}'`);
    return {
      timestamp,
      statuscode: decodeOptionalIdPart(parts[1]),
      mimetype: decodeOptionalIdPart(parts[2]),
      digest: decodeOptionalIdPart(parts[3]),
      length: decodeOptionalIdPart(parts[4]),
      urlkey: decodeOptionalIdPart(parts[5]) ?? "",
      original,
    };
  }
  if (parts.length < 3) throw new Error(`expected id '${SUBJECT_KIND}:<timestamp>:<status>:<mime>:<digest>:<length>:<urlkey>:<original-url>', got '${id}'`);
  const timestamp = parts[0]?.trim() ?? "";
  const digest = decodeURIComponent(parts[1] ?? "").trim();
  const original = decodeURIComponent(parts.slice(2).join(":")).trim();
  if (!timestamp || !original) throw new Error(`expected id '${SUBJECT_KIND}:<timestamp>:<status>:<mime>:<digest>:<length>:<urlkey>:<original-url>', got '${id}'`);
  return { timestamp, digest: digest === "no-digest" ? undefined : digest, original, urlkey: "" };
}

function waybackCaptureUrl(config: Pick<Config, "webUrl">, capture: CdxCapture): string {
  return `${config.webUrl}/web/${capture.timestamp}/${capture.original}`;
}

function labelsFromCapture(capture: CdxCapture): string[] {
  const labels = new Set<string>(["wayback", "capture", nativeStatus(capture)]);
  if (capture.statuscode) labels.add(`status:${capture.statuscode}`);
  const mimeLabel = normalized(capture.mimetype);
  if (mimeLabel) labels.add(`mime:${mimeLabel}`);
  const hostLabel = normalized(hostFromUrl(capture.original));
  if (hostLabel) labels.add(`host:${hostLabel}`);
  return [...labels];
}

function subjectFromCapture(config: Pick<Config, "webUrl">, capture: CdxCapture): Subject {
  const capturedAt = cdxTimestampToIso(capture.timestamp);
  return {
    id: captureSubjectId(capture),
    kind: SUBJECT_KIND,
    title: `Wayback capture of ${capture.original}`,
    description: `Internet Archive Wayback Machine capture from ${capturedAt}`,
    status: statusFromCapture(capture),
    created_at: capturedAt,
    updated_at: capturedAt,
    labels: labelsFromCapture(capture),
    assignee: undefined,
    url: waybackCaptureUrl(config, capture),
    native_status: nativeStatus(capture),
    priority: priorityFromCapture(capture),
    custom: {
      urlkey: capture.urlkey,
      timestamp: capture.timestamp,
      original: capture.original,
      mimetype: capture.mimetype,
      statuscode: capture.statuscode,
      digest: capture.digest,
      length: capture.length,
      captured_at: capturedAt,
      host: hostFromUrl(capture.original),
      raw: capture,
    },
  };
}

function textIncludes(value: string | null | undefined, needle: string): boolean {
  return (value ?? "").toLowerCase().includes(needle.toLowerCase());
}

function matchesConfiguredFilters(config: Config, capture: CdxCapture): boolean {
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = [capture.urlkey, capture.original, capture.mimetype, capture.statuscode, capture.digest, capture.length].join(" ").toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function matchesFilters(config: Config, capture: CdxCapture, params: SubjectListParams): boolean {
  if (!matchesConfiguredFilters(config, capture)) return false;
  const subject = subjectFromCapture(config, capture);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function sortCaptures(captures: CdxCapture[]): CdxCapture[] {
  return [...captures].sort((left, right) => right.timestamp.localeCompare(left.timestamp));
}

function listWindow<T>(items: T[], params: SubjectListParams, fallbackLimit: number): { items: T[]; nextCursor: string | null } {
  const offset = params.cursor ? Math.max(0, Number.parseInt(params.cursor, 10) || 0) : 0;
  const requestedLimit = params.limit && Number.isFinite(params.limit) && params.limit > 0 ? Math.trunc(params.limit) : fallbackLimit;
  const limit = Math.min(requestedLimit, fallbackLimit);
  const page = items.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  return { items: page, nextCursor: nextOffset < items.length ? String(nextOffset) : null };
}

function addCdxParams(url: URL, config: Pick<Config, "matchType" | "from" | "to" | "statusCode" | "mimeType" | "collapseDigest">): void {
  url.searchParams.set("output", "json");
  url.searchParams.set("fl", CDX_FIELDS.join(","));
  if (config.matchType) url.searchParams.set("matchType", config.matchType);
  if (config.from) url.searchParams.set("from", config.from);
  if (config.to) url.searchParams.set("to", config.to);
  if (config.statusCode) url.searchParams.append("filter", `statuscode:${config.statusCode}`);
  if (config.mimeType) url.searchParams.append("filter", `mimetype:${config.mimeType}`);
  if (config.collapseDigest) url.searchParams.set("collapse", "digest");
}

function capturesUrl(config: Pick<Config, "apiUrl" | "targetUrl" | "matchType" | "from" | "to" | "statusCode" | "mimeType" | "collapseDigest" | "limit">): URL {
  const url = new URL(config.apiUrl);
  url.searchParams.set("url", config.targetUrl);
  addCdxParams(url, config);
  url.searchParams.set("limit", String(config.limit));
  return url;
}

function captureDetailsUrl(config: Pick<Config, "apiUrl" | "targetUrl" | "matchType" | "from" | "to" | "statusCode" | "mimeType" | "collapseDigest">, id: string, targetUrl = config.targetUrl): URL {
  const parsed = parseCaptureSubjectId(id);
  const url = new URL(config.apiUrl);
  url.searchParams.set("url", targetUrl);
  addCdxParams(url, { ...config, collapseDigest: false });
  url.searchParams.set("from", parsed.timestamp);
  url.searchParams.set("to", parsed.timestamp);
  url.searchParams.append("filter", `timestamp:${parsed.timestamp}`);
  if (parsed.digest) url.searchParams.append("filter", `digest:${parsed.digest}`);
  url.searchParams.set("limit", "1");
  return url;
}

function parseCdxJson(value: unknown): CdxResponse {
  if (!Array.isArray(value) || value.length === 0) return { header: [...CDX_FIELDS], captures: [] };
  const header = Array.isArray(value[0]) ? value[0].map((field) => String(field)) : [...CDX_FIELDS];
  const rows = value.slice(1).filter(Array.isArray) as unknown[][];
  const captures = rows.map((row) => {
    const record: Record<string, string> = {};
    header.forEach((field, index) => {
      const value = row[index];
      if (value !== undefined && value !== null) record[field] = String(value);
    });
    return {
      urlkey: record.urlkey ?? "",
      timestamp: record.timestamp ?? "",
      original: record.original ?? "",
      mimetype: record.mimetype,
      statuscode: record.statuscode,
      digest: record.digest,
      length: record.length,
    };
  }).filter((capture) => capture.timestamp && capture.original);
  return { header, captures };
}

class WaybackCapturesClient {
  constructor(private readonly config: Config) {}

  async requestJson(url: URL): Promise<CdxResponse> {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME})`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Wayback CDX API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return parseCdxJson(JSON.parse(text));
  }

  async list(): Promise<CdxCapture[]> {
    return sortCaptures((await this.requestJson(capturesUrl(this.config))).captures.filter((capture) => matchesConfiguredFilters(this.config, capture)));
  }

  async get(id: string): Promise<CdxCapture> {
    return parseCaptureSubjectId(id);
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: WaybackCapturesClient; config: Config } | null = null;
  const runtime = (): { client: WaybackCapturesClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new WaybackCapturesClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const captures = (await client.list()).filter((capture) => matchesFilters(config, capture, params));
      const page = listWindow(captures, params, config.limit);
      return {
        subjects: page.items.map((capture) => subjectFromCapture(config, capture)),
        next_cursor: page.nextCursor,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromCapture(config, await client.get(params.id));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: true,
        native_status_values: ["2xx", "3xx", "4xx", "5xx", "unknown"],
        status_dispatch_hints: [
          { native_status: "2xx", status: "done" },
          { native_status: "3xx", status: "done" },
          { native_status: "4xx", status: "done" },
          { native_status: "5xx", status: "done" },
          { native_status: "unknown", status: "done" },
        ],
        custom_fields: ["urlkey", "timestamp", "original", "mimetype", "statuscode", "digest", "length", "captured_at", "host", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  WaybackCapturesClient,
  captureDetailsUrl,
  captureSubjectId,
  capturesUrl,
  cdxTimestampToIso,
  labelsFromCapture,
  listWindow,
  matchesConfiguredFilters,
  matchesFilters,
  nativeStatus,
  parseCaptureSubjectId,
  parseCdxJson,
  priorityFromCapture,
  sortCaptures,
  statusFromCapture,
  subjectFromCapture,
  waybackCaptureUrl,
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Internet Archive Wayback Machine CDX capture subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "WAYBACK_CDX_API_URL", description: `Optional Wayback CDX API URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "WAYBACK_WEB_URL", description: `Optional Wayback web base URL. Defaults to ${DEFAULT_WEB_URL}.`, required: false },
    { name: "WAYBACK_TARGET_URL", description: `Target URL or host query. Defaults to ${DEFAULT_TARGET_URL}.`, required: false },
    { name: "WAYBACK_MATCH_TYPE", description: "Optional CDX match type such as exact, prefix, host, or domain.", required: false },
    { name: "WAYBACK_FROM", description: "Optional CDX start timestamp, such as 20240101 or 20240101000000.", required: false },
    { name: "WAYBACK_TO", description: "Optional CDX end timestamp, such as 20241231 or 20241231235959.", required: false },
    { name: "WAYBACK_STATUS_CODE", description: `Optional status code filter. Defaults to ${DEFAULT_STATUS_CODE}; set to all to disable.`, required: false },
    { name: "WAYBACK_MIME_TYPE", description: "Optional MIME type filter such as text/html; set to all to disable.", required: false },
    { name: "WAYBACK_QUERY", description: "Optional local text query applied to capture metadata.", required: false },
    { name: "WAYBACK_COLLAPSE_DIGEST", description: "Set to false to keep duplicate capture digests. Defaults to true.", required: false },
    { name: "WAYBACK_LIMIT", description: `Optional list page size from 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.`, required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
