# Security Guidance

This file is the application-repository copy of the governance repository's
`openspec/security.md` **Data and Secret Handling** section. It exists so
standalone BeresCMS checkouts, including AI-assisted reviews, have the
applicable rules without access to the private governance repository.

The governance repository remains the source of truth. When that section
changes, update this copy in the same change and review both files together.

## Data and Secret Handling

- Use ORM/query bindings for untrusted values; never concatenate them into SQL.
  Allowlist dynamic identifiers or sort fields that cannot be parameter-bound.
- Restrict mass assignment and serialization to fields appropriate to the
  operation.
- Keep credentials, application keys, and tokens out of source,
  specifications, reports, logs, and durable memory. Use existing
  environment/configuration mechanisms.
- Never wipe or reset persistent databases. Validate migration and failure
  behavior without destructive operations against shared or production-like
  data.
