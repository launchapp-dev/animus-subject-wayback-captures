import { describe, expect, it } from "vitest";
import {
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
} from "./index";

const config = {
  apiUrl: "https://web.archive.org/cdx/search/cdx",
  webUrl: "https://web.archive.org",
  targetUrl: "example.com",
  statusCode: "200",
  collapseDigest: true,
  limit: 100,
};

const capture = {
  urlkey: "com,example)/",
  timestamp: "20020120142510",
  original: "http://example.com:80/",
  mimetype: "text/html",
  statuscode: "200",
  digest: "HT2DYGA5UKZCPBSFVCV3JOBXGW2G5UUA",
  length: "1792",
};

describe("Wayback capture helpers", () => {
  it("normalizes timestamps, builds ids, and parses ids", () => {
    const id = captureSubjectId(capture);
    expect(id).toBe("wayback.capture:20020120142510:200:text%2Fhtml:HT2DYGA5UKZCPBSFVCV3JOBXGW2G5UUA:1792:com%2Cexample)%2F:http%3A%2F%2Fexample.com%3A80%2F");
    expect(parseCaptureSubjectId(id)).toEqual({
      timestamp: "20020120142510",
      statuscode: "200",
      mimetype: "text/html",
      digest: "HT2DYGA5UKZCPBSFVCV3JOBXGW2G5UUA",
      length: "1792",
      urlkey: "com,example)/",
      original: "http://example.com:80/",
    });
    expect(cdxTimestampToIso("20020120142510")).toBe("2002-01-20T14:25:10.000Z");
    expect(cdxTimestampToIso("bad")).toBe("1970-01-01T00:00:00.000Z");
    expect(() => parseCaptureSubjectId("wayback.capture:bad")).toThrow(/expected id/);
  });

  it("builds CDX and Wayback URLs", () => {
    expect(capturesUrl(config).toString()).toBe(
      "https://web.archive.org/cdx/search/cdx?url=example.com&output=json&fl=urlkey%2Ctimestamp%2Coriginal%2Cmimetype%2Cstatuscode%2Cdigest%2Clength&filter=statuscode%3A200&collapse=digest&limit=100",
    );
    expect(capturesUrl({ ...config, matchType: "domain", from: "20200101", to: "20201231", mimeType: "text/html", limit: 3 }).toString()).toBe(
      "https://web.archive.org/cdx/search/cdx?url=example.com&output=json&fl=urlkey%2Ctimestamp%2Coriginal%2Cmimetype%2Cstatuscode%2Cdigest%2Clength&matchType=domain&from=20200101&to=20201231&filter=statuscode%3A200&filter=mimetype%3Atext%2Fhtml&collapse=digest&limit=3",
    );
    expect(captureDetailsUrl(config, captureSubjectId(capture)).toString()).toBe(
      "https://web.archive.org/cdx/search/cdx?url=example.com&output=json&fl=urlkey%2Ctimestamp%2Coriginal%2Cmimetype%2Cstatuscode%2Cdigest%2Clength&filter=statuscode%3A200&from=20020120142510&to=20020120142510&filter=timestamp%3A20020120142510&filter=digest%3AHT2DYGA5UKZCPBSFVCV3JOBXGW2G5UUA&limit=1",
    );
    expect(waybackCaptureUrl(config, capture)).toBe("https://web.archive.org/web/20020120142510/http://example.com:80/");
  });

  it("maps status, priority, and labels", () => {
    expect(nativeStatus(capture)).toBe("2xx");
    expect(nativeStatus({ ...capture, statuscode: "302" })).toBe("3xx");
    expect(nativeStatus({ ...capture, statuscode: "404" })).toBe("4xx");
    expect(nativeStatus({ ...capture, statuscode: "503" })).toBe("5xx");
    expect(nativeStatus({ ...capture, statuscode: "-" })).toBe("unknown");
    expect(statusFromCapture(capture)).toBe("done");
    expect(priorityFromCapture(capture)).toBe(2);
    expect(priorityFromCapture({ ...capture, statuscode: "404" })).toBe(3);
    expect(priorityFromCapture({ ...capture, statuscode: "503" })).toBe(4);
    expect(labelsFromCapture(capture)).toEqual(["wayback", "capture", "2xx", "status:200", "mime:text-html", "host:example-com"]);
  });

  it("maps CDX captures to Animus subjects", () => {
    const subject = subjectFromCapture(config, capture);
    expect(subject.id).toBe(captureSubjectId(capture));
    expect(subject.kind).toBe("wayback.capture");
    expect(subject.title).toBe("Wayback capture of http://example.com:80/");
    expect(subject.status).toBe("done");
    expect(subject.native_status).toBe("2xx");
    expect(subject.priority).toBe(2);
    expect(subject.created_at).toBe("2002-01-20T14:25:10.000Z");
    expect(subject.updated_at).toBe("2002-01-20T14:25:10.000Z");
    expect(subject.custom?.digest).toBe("HT2DYGA5UKZCPBSFVCV3JOBXGW2G5UUA");
    expect(subject.custom?.host).toBe("example.com");
  });

  it("parses CDX JSON, filters, and sorts captures", () => {
    const parsed = parseCdxJson([
      ["urlkey", "timestamp", "original", "mimetype", "statuscode", "digest", "length"],
      ["com,example)/", "20020120142510", "http://example.com:80/", "text/html", "200", "A", "1792"],
      ["com,example)/", "20030120142510", "http://example.com:80/about", "text/html", "200", "B", "1800"],
    ]);
    expect(parsed.captures).toHaveLength(2);
    expect(matchesConfiguredFilters({ ...config, query: "about" }, parsed.captures[1]!)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, query: "missing" }, capture)).toBe(false);
    expect(matchesFilters(config, capture, { status: ["done"] })).toBe(true);
    expect(matchesFilters(config, capture, { labels_all: ["host:example-com", "status:200"] })).toBe(true);
    expect(sortCaptures(parsed.captures)[0]?.timestamp).toBe("20030120142510");
  });

  it("windows paginated lists", () => {
    expect(listWindow([1, 2, 3, 4], { cursor: "1", limit: 2 }, 50)).toEqual({ items: [2, 3], nextCursor: "3" });
    expect(listWindow([1, 2, 3], {}, 2)).toEqual({ items: [1, 2], nextCursor: "2" });
  });
});
