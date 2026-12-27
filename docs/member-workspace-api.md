# Member workspace: read, contribute, moderate

This is a new private queue, not member access to the admin API. Keep public content in the existing editorial system and drafts in the private database. No third-party services, new user roles, or new secrets.

| Actor | Read public community pages | Read submission history | Submit | Review/publish or manage the website |
| --- | --- | --- | --- | --- |
| Anonymous | Yes | No | No | No |
| Signed-in, incomplete/pending/rejected | Yes | Own only | No | No |
| Signed-in, onboarding complete and membership approved | Yes | Own only | Activity and collaboration proposal only | No |
| Verified administrator | Yes | Moderation queue | Member route has the same eligibility checks | Existing admin tools + moderation |

The read-only sections use existing public page data. The private submission list contains only the session owner's rows; it accepts no arbitrary user filter. A submission does not grant access to private member records, media administration, editorial mutations, imports, roles, or audits. The queue is not a public directory. Submitted material must be suitable for public posting: do not enter phone, WeChat, email or other private details in the text.

## Provisioning

1. Confirm the intended database is **this installation**. Existing authentication, membership, editorial and audit schema must already exist. Follow the operator's ordinary backup and rollout policy.
2. Apply the small idempotent migration explicitly; do **not** run it on a Worker request, during build, or at application startup. It creates two empty private tables (submissions and [member profile preferences](member-profile-api.md)), two explicit queue indexes, and the tables' required primary-key/unique implicit indexes; it does not change existing member roles, content, profile visibility or rows. Both migrations execute in one transaction.
3. Switch to the release and verify at the existing origin using authorized accounts. A missing schema fails closed with `503 submissions_unavailable` on new routes; it never disables login or public pages. Rolling back the code may leave the additive schema in place; do not drop a table that contains submissions.

SQLite, local fixture:

```sh
DATABASE_PATH=/absolute/path/to/community.sqlite node scripts/member-submissions-migrate.mjs --apply
DATABASE_PATH=/absolute/path/to/community.sqlite node scripts/member-submissions-migrate.mjs --check
```

PostgreSQL: with the approved target's `DATABASE_URL` provided privately through the operator's environment, run the same commands with the extra `--allow-remote-db` flag. No connection values, member data or secrets belong in logs or commits. Check only reads the expected schema; it is not an authorization to modify a remote target.

## Requests

All endpoints reuse authenticated session cookies. Private responses are `private, no-store`. A write must include same-origin `Origin`, `Content-Type: application/json`, and `X-Profile-Owner: <current session user ID>`; the owner header **does not** supply identity. A review also requires `If-Match: "<revision>"`. Admins are checked against the session's persisted role, not client profile fields; mutation rechecks the role under the existing admin-role lock.

- **GET /api/member/submissions** — `{membership,canSubmit,items,total,limit,offset}`. Membership is `incomplete|pending|approved|rejected`. Empty history and denied submission permission are independent. Inbox rows include only `id,kind,title,city,eventDate,summary,status,revision,createdAt,reviewedAt`.
- **POST /api/member/submissions** — activity: `{kind:"event",title,city,eventDate:"YYYY-MM-DD",summary,requestId}`; proposal: `{kind:"collaboration",title,city,summary,requestId}` (no date field). Only these fields are accepted. Title 2–80, city 2–32 (e.g. 不限城市), description 10–1,000; plain text, no markup, 8 KiB body max. The caller generates a UUIDv4 for one submission attempt and reuses it for retries. Returns `201 {item}` in pending state, or `200 {item}` for the same account/key/content. Changing the payload under the same key is `409 request_id_conflict`; same text under a different key within 24h is `409 duplicate_submission` (subject to rate limit). At most three new submissions of either kind combined per account per rolling 24h. Unknown fields including publication status, attribution, media and actions are rejected.
- **GET /api/admin/submissions** — optional `status=pending|rejected|published`, or omit for all. Both list endpoints accept `limit` (1–50; default 20) and `offset` (default 0). The list envelope is `{items,total,limit,offset}`. No email, chat handle, profile or submitter identity is needed to render a moderation item.
- **POST /api/admin/submissions/:id/review** — `{decision:"publish"|"reject",confirm:true}`; only pending → published/rejected is valid. No bulk decision, edits or publication URL supplied by the caller. Returns `{item}`. Missing revision: 428; stale revision: 409. Reload the actual row after review retries or conflicts instead of blindly replaying. New publications re-check the author's current membership approval; reviewers can still reject a now-ineligible submission.

The publication transaction uses the existing editorial lock, validator, revision and audit system. It appends a plain-text CMS entry to the native public page: activities → `/events`, section `community-member-events`; collaborations → `/solutions`, section `community-member-collaborations`. Missing target or an incompatible existing section stops the transaction, leaving the submission pending. Regular admin content editing/reordering/removal still applies after publication. `published` in the submitter's history records the decision, not a guarantee that the editor has kept the post live. It is never republished by retry. No private profile fields enter the public record; the admin audit records IDs/status rather than free text. Rejection is private.

`node --test tests/member-submissions-api.test.mjs` exercises the real app entrypoint, SQLite transactions, cookie-based sessions, scope and conflict handling, actual editorial snapshots, and removal after publication using synthetic data only.
