# ADR-0015 — Graph mutations are pure functions over the YAML Document

**Status:** Accepted
**Date:** 2026-12-10
**Deciders:** @elastic/workflows-eng

Supersedes [ADR-0006](0006_graph_mutations_reuse_snippet_path.md).

## Context

ADR-0006 decided that graph mutations would reuse `insertStepSnippet` (extended with an
`insertAfterStepName` parameter) and write through the Monaco model with `pushUndoStop` /
`pushEditOperations`. That is not what shipped:

- `insertStepSnippet` was never extended, and graph mutations never touch the Monaco model.
- `duplicateStep` was planned and removed unused.
- The mutations are pure functions over the `yaml` `Document` AST in
  [`yaml_mutations.ts`](../../public/features/workflow_visual_editor/lib/yaml_mutations.ts).

ADR-0006 stayed `Accepted` while the code diverged, and its Context and Decision sections no
longer describe the system. This directory's contract is that an accepted ADR is superseded, not
edited, so the decision that actually holds gets its own record.

There are three ways to edit a step today, and they format differently: the actions-menu snippet
(`insertStepSnippet`), the `yaml_edit` helpers the Agent Builder tools use (they splice only the
changed range into the text), and the canvas mutations.

## Decision

Every canvas mutation (insert, delete, replace a step or trigger fragment, set a fallback) is a
pure function that takes the full workflow YAML and returns the new YAML:

- It parses with `parseDocument` and uses the AST to find and build nodes. The AST is how a step
  is addressed (ADR-0003, ADR-0007) and how a fragment is checked, which is why `steps: []`, a
  missing `steps:` and a step inside a branch need no special cases.
- **A mutation writes back only the text it changed**, by splicing the new node into the source
  range of the list it joins or leaves, as `yaml_edit_utils` does for the Agent Builder tools. A
  mutation must not rewrite lines it did not touch, since the user sees every such line as a change
  in the editor and in the version history. A rename writes each value that mentions the step where
  it stands. Where there is no range to splice into (`steps: []`, a missing `steps:`, a flow-style
  list, the last item of a list), or the edited text does not parse to the mutated document, the
  document is written back whole, in the list indentation, flow spacing and line endings the file
  was written in.
- It returns a `MutationResult`: either `{ success: true, yaml }` or
  `{ success: false, yaml, error }`, where `error` carries a machine-readable `code` and the data
  needed to build a message. The caller translates it; the module contains no user-facing text.
  A document that cannot be written back (an alias whose anchor the mutation removed) is a failure
  with the `yaml-serialize-error` code, never a throw.
- It never reads or writes the Monaco model. The caller commits the result with `applyYamlEdit`
  (ADR-0002). Undo works because the controlled editor `value` changes (ADR-0005), not because of an
  edit operation.
- Read helpers (`getStepFragment`, `getStepSourceRange`) do not change the node they read; only the
  write paths normalise a flow-style sequence to block style.
- `insertStepSnippet` remains the editor-menu insertion path, unchanged.

## Alternatives considered

**ADR-0006: extend `insertStepSnippet` and write through the Monaco model.** Not taken. It would
have made every mutation depend on a live Monaco model and a cursor-oriented API, and the extension
was never written.

**`@kbn/workflows-yaml` `yaml_edit` primitives (`insertStep`, `deleteStep`, `modifyStep`).** Not
taken, for the reason ADR-0006 gave: they have no production call sites.

**Serialise the whole document after every mutation.** This was the first implementation. It is
simple, and it keeps comments and unknown keys, but it rewrites the whole file: folded (`>`) text
is joined onto one line, and any other detail the library does not carry over changes with it.
Reading the list indentation, flow-collection spacing and line endings from the source and writing
them back removes the common cases of that; it does not remove the cause. It stays as the fallback
for the changes that have no range to splice into.

## Consequences

- Mutations are unit-tested with plain YAML strings, no Monaco model: `yaml_mutations.test.ts`
  covers success paths, every error code, flow-style and block-style steps, and fallback slots.
- A canvas edit changes the lines of the step or trigger it touches and no others. The step
  panel's YAML tab writes a fragment back through the same path, so the step being edited is the
  one that is written again. The comment lines above a step, and the blank line above them, go
  with the step when it is replaced or deleted, as the `yaml` library attaches them to it; the
  comment above the first step belongs to the list and stays.
- An edit is checked before it is used: the edited text must parse to the same content as the
  mutated document, otherwise the whole document is written instead. A bug in the splice then costs
  formatting, never the user's workflow.
- Graph mutations and editor-menu insertions are two implementations, which is the duplication
  ADR-0006 set out to avoid. A fix in `insertStepSnippet` does not reach the graph path, and the
  reverse. Splicing text into a node's range is also what `yaml_edit_utils` does, so the two can
  share a helper later.
- Adding a mutation means adding a `MutationError` code if it can fail in a new way, and a message
  for it in the stateful editor's `getMutationErrorMessage`.
- `setStepFallback` replaces any existing `on-failure.fallback` and keeps the sibling `on-failure`
  keys.
- `yaml_edit`'s insertion primitives remain exported and unused in production.
