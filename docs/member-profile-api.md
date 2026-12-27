# Member profile editing and individual visibility

The account profile and approved membership record remain private. This does not publish the existing member directory or backfill existing users. Members keep their completed onboarding data, existing membership review and roles. Editing cannot complete onboarding or approve membership by itself; incomplete members continue the existing onboarding flow. The /api/me/onboarding mutation remains closed after completion.

## Deployment

Use the existing explicit **scripts/member-submissions-migrate.mjs --apply** (and --check). It applies both apps/api/src/submissions/schema.sql and apps/api/src/profile/preferences-v1.sql in one transaction. No schema writes on HTTP requests, cold starts, build or automatic requests. No existing rows are changed and no profile is auto-published. Unmigrated installations continue old login/onboarding and public site operation; the new member-area profile endpoints fail closed and return 503 profile_unavailable until the migration. Public profile probes return 404; no hidden data is exposed.

The migration creates an empty private preferences table, one per owner with version, fixed avatar choice, visibility JSON, random public UUID (nullable), review version active at publication, and timestamp. Public UUID has a unique database constraint; no hash of email, login subject or account ID becomes a public identifier.

## API

Authenticated **GET /api/member/profile** returns:

    {
      user: { id, avatarPreset, /* optional displayName or admin indicator */ },
      profile: { nickname, hometown, roles, school, otherRole, introduction,
        contactType, contactValue, revision, completed },
      membership: "incomplete" | "pending" | "approved" | "rejected",
      preferences: {
        revision: 0, published: false, publicId: null,
        avatarPreset: "cloud-cat-01",
        visibility: {
          nickname: true, avatar: true, hometown: false, roles: false,
          school: false, otherRole: false, introduction: false,
          wechat: false, phone: false
        }
      }
    }

Visible flags are draft preferences, not internet publication by themselves. Owners first choose what to show and separately publish. Unpublished, unapproved or explicitly withdrawn profiles are not publicly readable.

- **PATCH /api/member/profile**: body {profile:{nickname:"New nickname"}}, accepting only known onboarding form fields with the same validation rules. Reject incomplete profiles. Send current profile revision in If-Match: "<revision>". Changed values revoke the corresponding visibility consent, including both contact flags whenever type/value changes. This protects against accidental publication of new data. Removing a role clears its associated optional private field by the existing rules. The preferences revision also advances, even if no public preferences existed.
- **PATCH /api/member/profile/preferences**: partial body such as {published:true,avatarPreset:"cloud-cat-08",visibility:{nickname:true,hometown:true}}. Send current preferences revision. Unknown properties, IDs, roles/status changes, custom avatar URLs, data URLs, SVG blobs or arbitrary values are invalid. Only twelve trusted application-local illustrations cloud-cat-01 through cloud-cat-12 are allowed. Default choices are stable per installation via a keyed mapping to a fixed preset; no account identifier or digest is returned. The previous avatar visibility setting is retained for these fixed options, unless explicitly changed. Uploads of arbitrary rasters/SVG and remote URLs are intentionally not supported; no new file or Storage credentials.
- Only currently approved members with completed profiles may publish. There must be at least one effective, nonempty visible field. Contact fields are **separately opt-in**: users must approve public WeChat or public telephone for their current type, express confirmContact:true when enabling or republishing a contact, and understand this is public internet access, not just member-only data; withdrawal cannot recall copied information. Auth email is never a contact option. Don't put private or third-party details in nickname, introduction or other free-form public text.
- Withdraw by PATCH prefs {published:false}. This revokes contact consent too; any subsequent publication creates a new random ID. If all effective fields are turned off (or changed and made private), publication also stops. If community membership is rejected or review status/version changes, the old published ID immediately becomes unavailable, including after a future reapproval; publish explicitly again.
- Both private PATCH endpoints require a cookie-authenticated session, same-origin Origin, JSON Content-Type and X-Profile-Owner equal to the session's owner. Use If-Match for the relevant independent revision; an exact same payload at the current revision is a no-op. For a stale revision (409), reload and review current state instead of replaying blindly. The full private envelope is returned on success.
- **GET /api/public/profiles/:publicId** returns {profile:{publicId,nickname?,avatarPreset?,hometown?,roles?,school?,otherRole?,introduction?,wechat?,phone?}}. An explicit whitelist means no auth identifiers, email, raw preferences, login subject, administrative role, review fields, draft, internal account IDs or private contact values are serialized. Current completion and approved review version are rechecked on every read in the same statement. There is no list or reverse lookup, and rejected, unknown, old and withdrawn IDs are indistinguishable (404). Public responses use no-store and noindex; render text, not markup.

The private /api/me and onboarding response includes the stable user.avatarPreset, so the existing account menu can use the same illustration; anonymous results remain null. The local presets are not identity or user-upload endpoints.

## Verification

Run **node --test tests/member-profile-api.test.mjs**; tests exercise the actual app router, SQL transaction, cookie authentication, unpublished defaults without row backfill, field-by-field publication, cross-account and anonymous access, contact consent and scrubbing on edits, preset-only avatar validation, revisions and concurrency, review revocation, replay prevention, private legacy onboarding compatibility and explicit dual-table migration. All fixtures are synthetic; no actual member data, login or upload is used.
