# Changelog

## Unreleased

- Return 401 instead of 500 when a login username or development password contains non-ASCII characters; credentials are compared as UTF-8 bytes in constant time.
- Require `exp`, `iat` and `sub` on bearer tokens so a token without an expiry is never accepted.
- Validate provider `base_url` by parsed scheme and exact host instead of a string prefix: lookalikes such as `http://localhost.example.com` or `http://localhost@example.com` and URLs with embedded credentials are rejected, and a stored slot that fails the rule resolves as unconfigured.
- Report an unreachable or failing API on the Web login as unavailable (503/502) rather than as a wrong password or an unhandled error, and return a JSON 502 from the backend proxy when the API cannot be reached.
- Add authentication tests and a Web login exchange unit test.
- Override `source-map-js` to 1.2.2 for GHSA-68fv-2mgg-jv7q (production path next -> postcss) and update only that component's inventory, SBOM and license entry.
- Upgrade Next.js and `eslint-config-next` from 16.3.8 to 16.4.6 and override `semver` to 6.3.2/7.8.6 after the production audit began reporting 12 advisories (2 critical); `sharp` moves to 0.35.6 with it. Exactly 41 locked packages are replaced, and only their inventory, SBOM and license entries change.
- Web: keep visited screens in browser memory and refresh them in the background (never on disk; cleared on logout, on any 401 and after every write), replace the blank loading box with skeletons, and open the patient screen with four requests instead of six.
- Web: load the main screens' pages ahead of the click and a patient's page on hover, focus or touch, so a first visit no longer sits behind the loading placeholder for about 0.3 s.
- Web: move colour, type and spacing to design tokens with a dark theme; add shared buttons, notices, form controls, page headers and skeletons; rebuild the dashboard around stat tiles; raise the smallest text to 13px; replace developer vocabulary on screen with plain Chinese.
- Web: fix the review search, which sent a status the API rejects (`status=VERIFIED`).
- Split the largest files without changing behaviour: notes routes (1,743 lines) into `app/api/notes/`, the import pipeline (1,392) into the `app/services/pipeline/` package, the note editor (1,325) and the patient timeline (1,173) into hooks and view components. The OpenAPI description is byte-identical across the backend split.
- **API change:** `GET /api/v1/reviews` returns one page, `{items, total, limit, offset}` (default 50, max 100), instead of every record.
- Count visits for the patient list with one grouped query instead of loading every visit; resolve import-status links in one query and write only when batch counters changed, so an idle status poll is read-only.
- Declare response shapes for `GET /api/v1/dashboard` and `GET /api/v1/patients` (responses byte-identical), and generate `apps/web/lib/api-types.gen.ts` from the API with `scripts/generate_api_types.py`; the backend suite fails when that file is out of date.
- Add `tests/test_speed_budget.py`: SQL-statement and time budgets for nine everyday read endpoints on synthetic data, run on every platform and on PostgreSQL in CI.
- Fix the location recorded on a review record when its reason code is missing from the critical-field table: `field_path` is now `document.ingestion` instead of `d`, the first character of that path (a one-element tuple was written without its comma). This is a documented exception to the ingestion freeze (`docs/OPEN_DECISIONS.md`, 2026-12-25): accept/unresolved decisions and clinical writes are unchanged, and existing rows are left as they are, with no migration or backfill.

Apart from that `field_path` value, clinical ingestion, matching, dose calculations, deterministic prescription comparison and append-only writing behavior are unchanged. No schema migration is added.

## 0.2.0-rc.1 — 2026-10-05

- Prepare a fresh public source tree with Apache-2.0 licensing and FU HAO attribution.
- Add an isolated synthetic demo, truthful per-service privacy documentation, and project-local installation commands.
- Lock Python transitive dependencies with hashes, pin container digests, and use Valkey for deployment queues.
- Make the isolated E2E runner portable while preserving fail-closed ownership and port checks.
- Add CI, release-content checks, dependency inventory and contribution templates.
- Fix an evidenced cross-platform storage-key boundary bug; reject Windows drives and backslashes on POSIX as well as Windows.
- Keep frontend timestamp tests independent of the host timezone and cover UTC and Asia/Shanghai explicitly.
- Confirm authored synthetic dictionary mappings through the ordinary demo API and isolate backend networking while retaining the localhost browser entry.

Clinical ingestion, matching, dose calculations, deterministic prescription comparison and append-only writing behavior retain their existing semantics. No business schema migration is added. This candidate is an engineering preview, not a clinical-accuracy or production-readiness claim.
