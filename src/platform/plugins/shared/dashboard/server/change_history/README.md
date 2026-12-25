# Dashboard change history

Dashboard versions are recorded with `@kbn/change-history` (`module: dashboard`, `dataset: dashboards`, `objectType: dashboard`).

## Sequence policy

Every history event stores its version as `object.sequence`. The UI shows it as the version number (`v{n}`), and the history client orders events by it (newest first), falling back to `@timestamp` and `event.id`. The dashboard saved object stores the latest sequence as `historySequence`, and every versioned write continues from it (`getNextHistorySequence`). When it is absent (a new dashboard, or one saved before it existed), the next sequence is the latest history sequence plus one (`getHistorySequences`), or `INITIAL_HISTORY_SEQUENCE` (`1`) when there is no history.

- **Create**: deleting a dashboard does not delete its history, so a dashboard created with an explicit ID that still has history continues from the latest existing sequence + 1, keeping new versions ordered above the deleted dashboard's. The sequence is stored on the new saved object.
- **Update**: a new version is recorded only when the stored content (attributes or references) changed (`hasContentChanged`). Otherwise, no history event is written and the stored `historySequence` is carried over unchanged (updates replace attributes, and `hasContentChanged` ignores `historySequence`).
- **Delete**: recorded as a `dashboard_delete` event with the next sequence, like any other version, so a dashboard recreated with the same ID continues after it. The event waits for the index refresh so that a recreate reads it. Saved object deletes take no version check, so an update racing a delete can still share a sequence.
- **Restore**: is a regular update with the restored snapshot, so it creates a _new_ version rather than rewinding. The event stores `metadata.restoredFrom` (the restored version).
- **Concurrency**: updates send the saved object `version` (optimistic concurrency control). A concurrent writer therefore gets a 409 before it can write a version, and because `historySequence` is stored in the same write, two saves can never share a sequence, regardless of when the history index refreshes.
- **Best effort**: the history write happens after the saved object write. A failed history write is swallowed and does not fail the save. Because `historySequence` is stored in the same write, that change has no version and the next save continues from the stored sequence, leaving a gap. No version is marked current until a later write succeeds.
- **Unreadable history**: only dashboards with no stored `historySequence` (new, or saved before it existed) read history to find their next sequence. If that read fails, the sequence falls back to `INITIAL_HISTORY_SEQUENCE`, which can collide with existing versions. Dashboards with a stored sequence are unaffected.

## Panel replacement

Snapshots are recorded as stored: building a snapshot on create, update or delete never replaces panels (the `getReplacementPanel` hooks), and `changeCount` is computed from stored snapshots.

Previews, compares and restores show panels replaced, as a dashboard read shows them (`replaceHistoryPanels`, which runs the read's shared `replacePanels` step):

- **Details**: replaces the snapshot's panels, top level and in sections, with the requesting user's saved objects client before responding.
- **Restore**: stores the snapshot as it was through the update, then replaces the panels of the response. The browser publishes that response as the dashboard's last saved state without saving again, so a replaced response leaves no unsaved changes and records no extra version.

A panel whose replacement throws is dropped from the response, and the warning is logged on the server. The restore response also returns it as a `dropped_panel` warning (`{ data, warnings }`, the shape of a read), so the browser warns the user before a later save removes the panel from the saved object. Change history never checks feature flags or panel types: each panel type's hook decides what it replaces.

## Event metadata

- `restoredFrom`: version that was restored (restore only).
- `changeCount`: number of changes compared with the previous version, computed once at write time.
