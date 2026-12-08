---
name: saved-objects-model-versions-review
description: Review rules for Saved Object model versions in Kibana - the forwardCompatibility eviction direction, zero-downtime read and write compatibility, new document variants, data_backfill / data_removal / unsafe_transform safety, the document ACL, credential-bearing attributes, brand-new types, and kbn-check-saved-objects-cli fixtures. Use when reviewing or writing a change that adds or edits a `modelVersions` entry, registers a new Saved Object type, or adds a fixture under packages/kbn-check-saved-objects-cli/src/migrations/__fixtures__. Complements saved-objects-style-review (mappings) and encrypted-saved-objects (ESO types).
---

# Saved Object model versions review

A shipped model version cannot be taken back. In Serverless and during rolling upgrades two Kibana versions run against the same index, and a Serverless rollback makes the previous version read documents the new one wrote. Most defects below corrupt or drop persisted data only after the next release, so CI passes on the PR that introduces them.

Related skills, read them instead of repeating their rules:

- `saved-objects-style-review`: which fields to map, `dynamic: false`, `mappings_addition` versus root `mappings`, two-release rollout for searchable fields, unconditional `registerType`.
- `encrypted-saved-objects`: read it when the touched type's `name` string is the `type` of an `encryptedSavedObjects.registerType(...)` call (search the whole plugin, some register in `plugin.ts`). It holds the `createModelVersion`, AAD, Serverless, and ESO snapshot rules.

Resolve the type constant (for example `PACKAGE_POLICY_SAVED_OBJECT_TYPE`) to its string (`fleet-package-policies`). Fixture directories and ESO registrations use the string.

API reference: `src/core/packages/saved-objects/server/src/model_version/` (`SavedObjectsFullModelVersion`, `model_change.ts`, `schemas.ts`), and `docs/extend/key-concepts/saved-objects/structure.md`, `create.md`, `update.md`, `validate.md`.

## 1. CI already enforces these: do not report them

The "Check changes in Saved Objects" step runs `node scripts/check_saved_objects` on every PR against the merge-base snapshot and, for PRs to `main`, against the current Serverless release. It fails the build with these rule ids (`packages/kbn-check-saved-objects-cli/src/findings/types.ts`). A finding that restates one is noise:

- `model-version/numbers-must-be-consecutive`, `existing-type/too-many-new-model-versions` (one new model version per type per PR, checked against both baselines), `existing-type/deleted-model-versions`, `existing-type/mutated-existing-model-version`, `existing-type/mutated-migrations`.
- `model-version/missing-schemas`, `model-version/missing-forward-compatibility`, `model-version/missing-create-schema`, `model-version/missing-update-schema` (once a version sets `schemas.update`, every later one must), `existing-type/schema-breaking-changes`.
- `model-version/mappings-not-in-schema`, `existing-type/new-mappings-not-in-model-version`, `existing-type/mappings-changed-without-new-model-version`, `existing-type/removed-mapped-properties`, `model-version/mapping-index-false`, `model-version/mapping-enabled-false`.
- `new-type/keyword-missing-ignore-above`, `existing-type/keyword-missing-ignore-above`, `new-type/invalid-name-title-field-type`, `existing-type/invalid-name-title-field-type`.
- `new-type/legacy-migrations`, `new-type/missing-initial-model-version`, `model-version/initial-must-be-schema-only`.
- `model-version/fixture-missing`, `model-version/fixture-invalid`, `documents/fixture-mismatch`.

Know their scope so you do not raise false findings:

- Numeric keys (`2: {...}`) and string keys (`'2': {...}`) are the same at runtime. Core's own examples use numeric keys.
- A brand-new type needs model version `1` with `changes: []`, no fixture (fixtures load only for existing types that gain a model version, `validate_updated_types.ts`), and no core snapshot update. The core-side `check_registered_types.test.ts` no longer exists.
- `name` / `title` must be `text` only when `management.importableAndExportable === true`. A hidden, non-exportable type may map `title` as `keyword`.
- On an existing type, a pre-existing `ignore_above` or `name` / `title` gap only logs a warning; only newly introduced fields fail. `index: false` / `enabled: false` is checked only on the fields the new version adds.
- The check sees only types registered when Kibana boots with default config. A type behind a default-off flag escapes every rule above; review its model versions against this list by hand.

## 2. `forwardCompatibility` evicts down to the reader's version

Every read path (`get`, `bulkGet`, `find`, `resolve`, and the reads inside `update` / `bulkUpdate`) migrates with `allowDowngrade: true`. When the stored document is newer than the reader, `DocumentMigrator` downgrades it to the reader's own latest version N, and `DocumentDowngradePipeline.applyVersionSchema()` applies `versionSchemas[N]`, the `forwardCompatibility` of version N. So version N's schema must keep every attribute N knows and drop only attributes N has never heard of.

Defect: a `forwardCompatibility` function in version N that removes the fields version N adds.

```ts
// WRONG in the version that ADDS these fields
forwardCompatibility: (attrs: unknown) => {
  const { otlp_exporter: _, is_default_otel: __, ...rest } = attrs as Record<string, unknown>;
  return rest;
},
```

Once version N+1 ships, every node still on N (rolling upgrade, Serverless rollback) strips those fields from every document it reads, and any `update` it serves writes the stripped document back (section 3). Report it as P1, persisted data lost. The same defect in schema form is `schema.object({}, { unknowns: 'ignore' })` on a type with attributes: it evicts every attribute.

CI does not catch it on the PR that adds N. The rollback test there (`getPreviousVersionType` deletes the latest model version) exercises version N-1's schema. Version N's schema first runs in the PR that adds N+1, and only if the `10.<N>.0` fixture documents carry N's fields.

Suggest one of these fixes:

- `SchemaVN.extends({}, { unknowns: 'ignore' })` when the `create` schema enumerates the shape. It keeps every known field and strips the rest, the form `create.md` recommends.
- The identity function `(attributes: unknown) => attributes` when `create` is a partial `unknowns: 'allow'` schema. It keeps everything.

Backward compatibility never needs the new version to strip its own fields: documents it writes are read by older nodes through the older version's already shipped schema.

An object-form schema calls `schema.validate()` on the attributes (`backward_conversion_schema.ts`), so a document that does not satisfy it makes the read throw. Do not accept a `forwardCompatibility` that asserts more than the shape: required fields that older documents lack fail every read of those documents (P2).

## 3. Zero-downtime reads and writes

- `update` and `bulkUpdate` rewrite the whole document. The repository reads the stored document, migrates it (downgrading on an older node), merges the passed attributes, and indexes the full result (`api-server-internal/src/lib/apis/update.ts`). Any attribute the reader's `forwardCompatibility` dropped is lost on the next update from that node, even when the caller passes a single attribute.
- A new field without a `data_backfill` is `undefined` on every document written before the change, and on documents an older node creates during the rollout. Flag new read sites that assume it is set (P2). When the type defines `schemas.update`, a field the new version makes required without a backfill fails `update` validation on those documents (P2).
- `data_removal` comes at least one release after the code stopped reading the field and the field left the `create` and `forwardCompatibility` schemas (`update.md`, "Removing an existing field"). A `data_removal` for a field the previous release still reads loses that data on rollback (P1).
- A field that is mapped for search is backfilled first and queried a release later. `saved-objects-style-review` owns that rule.

## 4. A new document variant needs a creation gate

A new `schema.oneOf` branch, or a discriminator value such as `engine: 'v2'` with a different shape, is not a set of new optional fields. Older nodes read the variant through the previous version's shipped `forwardCompatibility`, which predates the variant and usually requires the old shape's fields. `validate()` throws, so every read of a variant document on an older node fails, and `find` fails the whole page that contains one.

Report a variant that can be created as soon as the model version ships (P2, P1 when it blocks a core workflow such as listing the type). The PR must gate creation until every node runs the new version, and say where the gate is. Check every write path: an `importableAndExportable: true` type also receives documents through Saved Objects import, and Fleet package installs create some types.

## 5. Transforms

- `data_backfill` only fills fields introduced in the same version (`model_change.ts`). Rewriting an existing field's value is corruption-prone: older nodes read the rewritten value. Its result is deep-merged into the attributes (`lodash.merge`), so arrays merge by index and an `undefined` value cannot clear a field.
- `data_backfill` and `unsafe_transform` are deterministic and accept any document the type has ever stored. A not-yet-migrated document is transformed during the migration and again on every read until it is rewritten. `Date.now()`, `new Date()`, or random ids give different values per read, and a throw on a legacy or partial document fails the migration and blocks Kibana startup (P1).
- Mutating the input document in place is fine. Read paths hand the fetched document over without a deep clone (`allowSkipClone`), and transforms may mutate it. Do not report it.
- `unsafe_transform` is written as `transformFn: (typeSafeGuard) => typeSafeGuard(fn)` and is a last resort (`model_change.ts` asks authors to reach out to Kibana Core). Report one that renames an attribute or changes its type or meaning: an older node's `forwardCompatibility` can strip unknown keys but cannot undo a rename, so rollback reads break (P1 if a write-back follows, otherwise P2). The single `unsafe_transform` that `encryptedSavedObjects.createModelVersion` produces is expected.
- `document.acl` is reserved. `DocumentMigrator` restores the stored ACL when a transform drops it, sets it to `null`, or empties it, so a model version cannot clear an ACL. No model version may set one until the ACL it writes is validated (issue #308416). Setting `acl` in a transform is P1 (access scope changed without validation). Code that expects a transform to clear it is a silent no-op (P2).

## 6. Credential-bearing attributes

Settle at-rest protection in the PR that adds the attribute. Report a new attribute that holds a private key, token, password, connection string, or a free-form `headers` map, stored in plaintext while sibling secrets of the same type are encrypted or kept in a secret store (P1, exposure). Values written before a later fix stay plaintext in the index. For an ESO type, moving an existing attribute into `attributesToEncrypt` is unsupported in Serverless (`encrypted-saved-objects`). Do not report fields that are public by design, such as a CA certificate.

## 7. Fixtures for the check CLI

`packages/kbn-check-saved-objects-cli/src/migrations/__fixtures__/<type name>/10.<N>.0.json` holds `"10.<N-1>.0"` and `"10.<N>.0"` arrays of attribute objects. The check migrates the previous documents up and compares them with the new ones, rolls back with the previous type definition and compares them with the previous ones. `{ "$match": "uuid" | "string" | "number" | "boolean" }` matches generated values.

Report a `10.<N>.0` fixture whose documents copy the previous sample and never carry the fields or the variant version N adds (P3). Both checks then pass without exercising the change, and the next version's rollback check cannot catch a wrong eviction schema. `--fix` builds the template from the `create` schema, so `unknowns: 'allow'` types get an empty template and need hand-written documents.

## 8. Tests

- A `data_backfill` or `unsafe_transform` with branching logic needs a unit test that migrates a fresh and a legacy document. Use `createModelVersionTestMigrator` from `@kbn/core-test-helpers-model-versions` (`validate.md`). Report a missing test only for logic that can regress (P3).
- A non-trivial `forwardCompatibility` function deserves a downgrade test (`fromVersion` above `toVersion`) with a document that carries the version's own fields.
- ESO types: the round-trip test in `encrypted-saved-objects`.

## Severity guide (Libra P0-P4)

- P1: eviction that drops a version's own fields, `data_removal` before reads stopped, a transform that throws on stored documents, setting `acl`, a plaintext credential next to protected siblings.
- P2: ungated new variant, read sites that assume an un-backfilled field, `forwardCompatibility` or `update` validation that rejects existing documents, code that expects a transform to clear `acl`.
- P3: fixture that does not exercise the change, missing tests for transform logic.
