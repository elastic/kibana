# src/core

Code lives in `src/core/packages/`, organized by domain (e.g., `http`, `elasticsearch`, `saved-objects`). Each domain contains sub-packages following a naming convention.

## Entry points and source layout

See the [source conventions](CONVENTIONS.md#organising-service-code).
Group contracts, implementations, tests and mocks by service. Preserve existing
file boundaries when consolidating packages. Import directly within the package.

- `index.ts`: public types and pure runtime exports. Use type-only re-exports so
  reading the API does not load the service.
- `internal.ts`: Core-only implementation. Do not deep-import `src/` across packages.
- Use a named entry point when consumers need a small part of a package without
  loading the rest. It inherits the package's visibility: `saved-objects/server/indices.ts`
  is shared, while `http/server-internal/logging.ts` is private.
- `mocks.ts` and `test_helpers.ts`: shared test entries. Use `internal.mocks.ts`
  for Core-only test doubles. In production packages, add `test_helpers.ts` to
  `build.extraExcludes` in `kibana.jsonc`: the build filters mock files and
  `test_helpers` directories automatically, but not `test_helpers.ts` files.
- A separate `-internal` project can keep a widely consumed contract lightweight
  or avoid project cycles. Some test doubles still live in `-mocks` projects.
- Keep browser and server implementations separate; use `common` for shared code.

## Visibility

For packages under `src/core/packages/`, the source classifier treats every
file under the package's `src/` directory as private, even if the package has
no `internal.ts`. At the package root, `internal.ts` and `internal.mocks.ts`
are always private. `mocks.ts` and `test_helpers.ts` are shared even in private
packages, but production code must not import test helpers or mocks.

Each package declares `visibility` in its `kibana.jsonc`:

- **`shared`** — any package in Kibana may import it. Used for public API types (`-server`, `-browser`, `common`) and mocks (`-mocks`).
- **`private`** — only other `src/core` packages may import it. Used for all `-internal` packages since they contain implementation details that should not leak to plugins.

The `@kbn/imports/no_group_crossing_imports` lint rule enforces `private` for every package under `src/core`. It rejects an import of a Core-private package from a file outside `src/core`, unless the file is in `packages/kbn-eslint-plugin-imports/src/helpers/core_private_importers.ts`. That list holds the files that imported a Core-private package when the rule was added. `@elastic/kibana-core` owns the list, so a new entry needs their review. Entries are not removed automatically; when a change removes the last Core-private import from a listed file, remove its entry too.

## KEEP THIS FILE UP TO DATE

If you (agent working in `src/core`) notice a discrepancy between this document and the actual code while working in `src/core`, include a fix to this AGENTS.md as part of your changeset.

## Related docs

- `src/core/CONVENTIONS.md` — plugin structure, API design, and mock patterns
