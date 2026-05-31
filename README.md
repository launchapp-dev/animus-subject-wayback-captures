# animus-subject-wayback-captures

Internet Archive Wayback Machine CDX capture subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-wayback-captures --require-signature
```

## Configuration

Optional environment:

- `WAYBACK_CDX_API_URL` defaults to `https://web.archive.org/cdx/search/cdx`.
- `WAYBACK_WEB_URL` defaults to `https://web.archive.org`.
- `WAYBACK_TARGET_URL` is the target URL or host query. Defaults to `example.com`.
- `WAYBACK_MATCH_TYPE` passes a CDX match type such as `exact`, `prefix`, `host`, or `domain`.
- `WAYBACK_FROM` filters captures from a CDX timestamp such as `20240101`.
- `WAYBACK_TO` filters captures through a CDX timestamp such as `20241231`.
- `WAYBACK_STATUS_CODE` filters by HTTP status. Defaults to `200`; set to `all` to disable.
- `WAYBACK_MIME_TYPE` filters by MIME type such as `text/html`; set to `all` to disable.
- `WAYBACK_QUERY` applies a local text query to capture metadata.
- `WAYBACK_COLLAPSE_DIGEST` collapses duplicate digests unless set to `false`.
- `WAYBACK_LIMIT` caps each list page between 1 and 500 captures. Defaults to `100`.

## Subject Kind

This plugin serves `wayback.capture` subjects. Subject ids are shaped as:

```text
wayback.capture:20020120142510:HT2DYGA5UKZCPBSFVCV3JOBXGW2G5UUA:http%3A%2F%2Fexample.com%3A80%2F
```

The plugin maps public CDX rows to Animus subjects. URL key, capture timestamp,
original URL, MIME type, status code, digest, length, host, and raw CDX metadata
are preserved in `custom`.

## Source

The default source is the public Internet Archive Wayback Machine CDX Server API:

- `https://github.com/internetarchive/wayback/blob/master/wayback-cdx-server/README.md`

Subject URLs point at the corresponding Wayback capture.
