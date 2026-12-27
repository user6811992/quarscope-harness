# Auth hardening: personal access tokens

Status: implemented. PATs are stored hashed; URL query tokens are rejected by
default. The master token is still read from the environment (see limits).

## What changed

- PATs are generated with 32 random bytes (`pat_` + 64 hex characters).
- Only `sha256(token)`, a short `token_prefix`, metadata, and scopes are stored.
  The plaintext token is returned once by `mint()` and is never written to the
  database or returned by `list()`.
- `verify()` hashes the supplied token and looks up the hash. Unknown/expired
  tokens fail closed. `mint()` sets a 30-day default expiry (`expires_at`),
  overridable via the `expiresAt`/`ttlMs` option.
- Existing plaintext PAT rows are migrated in place by schema v27: the old
  `token` column is dropped and replaced with `token_hash` / `token_prefix`.
  Existing tokens continue to work. Back up the database before upgrading.
- The built-in web and MCP HTTP transports read tokens from
  `Authorization: Bearer ...` only. A `?token=...` request is rejected with
  `token_in_query_rejected` unless `QUARSCOPE_ALLOW_URL_TOKEN=1` is explicitly
  set. The opt-in exists only for legacy clients and should be removed.
- Master-token comparison hashes both sides before a constant-time compare,
  fixing comparison length leaks. The master token still comes from
  `QUARSCOPE_TOKEN`/`LOCALAI_TOKEN`; use an OS secret manager or a protected
  environment, not a shell history file.
- API/token listings never include the token or its hash. `/pats` shows only
  id, name, scopes, created, and prefix.

## Operational notes

- Rotate any token that may have been exposed in a URL, proxy log, browser
  history, or terminal transcript. Revoke by id, then mint a new token.
- Back up `harness.db` before upgrading; migration rewrites the `access_tokens`
  table and drops the plaintext column.
- If you run behind a reverse proxy, ensure it does not log query strings or
  `Authorization` headers. Prefer header auth and HTTPS.
- `QUARSCOPE_ALLOW_URL_TOKEN=1` weakens this hardening; treat it as temporary.

## Tests

`tests/access_tokens_auth.test.js` covers hashing, listing without secrets,
revocation, and legacy migration. `tests/v078.test.js` covers query rejection,
header acceptance, and the opt-in path.

## Limits

- SHA-256 is used because PATs are high-entropy and random; it is not a slow
  password KDF. Do not use low-entropy secrets with this scheme.
- PATs expire after 30 days by default and must be rotated manually (revoke by
  id, then mint a new token); automated rotation reminders are not yet provided.
- The master token is an environment secret, not a vault entry. A future vault
  integration should load it without exposing it in process listings where
  possible.
- This does not add TLS; terminate TLS at a trusted reverse proxy or use the
  existing local-only bind.