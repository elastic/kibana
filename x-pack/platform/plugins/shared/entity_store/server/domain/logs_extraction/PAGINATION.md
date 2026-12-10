# Logs Extraction Pagination

Three nested loops process raw log documents into aggregated entity rows.

**Window cap outer loop**: When the gap between `fromDateISO` and the effective window end (`now - delay`) exceeds `maxTimeWindowSize + GRACE_PERIOD` (default `15m + 30s`), the run processes the time range as a sequence of capped `[fromSub, toSub]` sub-windows of width `maxTimeWindowSize`, advancing within a single execution until the effective end is reached. Sub-windows are an in-memory iteration concept — the saved-object schema is unaware of them. Crash recovery uses the per-slice persistence emitted by the inner outer-loop (last `checkpointTimestamp` written).  Manual `specificWindow` / `windowOverride` runs bypass capping and run as a single pass.

**Outer loop — log slices**: Each iteration runs a **boundary probe** (`buildLogPaginationCursorProbeEsql`) to locate the inclusive end of the next raw-log slice. The probe samples the logs (`SAMPLE p`), sorts by `@timestamp ASC`, limits to the scaled page size `round(maxLogsPerPage × p)`, then aggregates `MAX(@timestamp)` and `COUNT(*)`. `p` comes from `pickSampleProbability`: `0.1` by default, raised up to `1` (no `SAMPLE` stage) when `maxLogsPerPage` is too small to keep 2500 sampled rows. A page below the scaled limit signals the last slice; a saturated page means more slices may follow. When extraction sampling is active the page size is scaled by the rate and the first slice is probed twice, see [Slice scaling](#slice-scaling). The last slice always ends at `toDateISO`, not at the probe's `MAX(@timestamp)`, so logs the sampled probe missed at the tail are still extracted.

**Inner loop — entity pages**: Each log slice is processed via `buildLogsExtractionEsqlQuery`. Results are paginated by entity id only, up to `docsLimit` entities per query. On later pages `WHERE id > paginationId` runs right after the `EVAL` that computes the id, before `STATS`, so rows of entities that earlier pages already emitted never reach `STATS`, `LOOKUP JOIN` or `postAggFilter`. After `STATS` (or after `postAggFilter` when the definition has one) the query does `SORT entity.EngineMetadata.UntypedId ASC` and `LIMIT docsLimit`. The id is derived only from identity fields, so the order does not change when the query samples.

**Writes**: Each entity page is written to the latest index without a refresh. The pages of a slice cover different entities, so a page never reads what an earlier page wrote. The index is refreshed once, after the last page of the slice, if the slice read any entity row or resumes an interrupted slice. The refresh does not depend on what the writes changed: after a failed refresh, the next run writes the same pages again, and those writes are no-ops that still have to be made searchable. The next slice reads the stored entities through `LOOKUP JOIN`, so it must find this slice's writes searchable, or it would merge against old data and overwrite them. A refresh that fails, or answers with failed shards, is tried again twice, after 0.5 s and then 1 s. An aborted run is not tried again. If the refresh still fails, the run stops and the checkpoint stays before the slice. The next run reads the slice again, which is safe because the upserts are idempotent.

The probe sampling above only finds slice bounds. Extraction itself samples only in the non-priority process, see [Non-priority adaptive sampling](#non-priority-adaptive-sampling).

---

## Cursors

| Cursor | Persisted field | Semantics |
|--------|----------------|-----------|
| **Checkpoint** | `checkpointTimestamp` | Dual-purpose: (1) `fromDateISO` lower bound for the window on recovery; (2) inclusive `@timestamp >=` lower bound fed to the next probe after the first iteration. Set to the slice end after each completed slice. While a slice's entity pages are in flight it stays at the slice start, so a resumed run re-enters the same slice. Cleared to `null` when the full run completes. |
| **Entity cursor** | `paginationId` | Untyped entity ID of the last ingested entity page. Set mid-inner-loop; cleared when the slice completes. |
| **Pinned slice end** | `sliceEndTimestamp` | Inclusive end of the in-flight slice. Set together with `paginationId`; cleared when the slice completes. On resume it replaces the probe, because a sampled probe can return a different end on every run. |
| **Pinned sampling rate** | `sliceSamplingRate` | Extraction sampling rate of the in-flight slice, `null` when the slice was not sampled. Set and cleared together with `sliceEndTimestamp`. On resume it is reused as-is. |

The resume cursor is `paginationId` within the pinned bounds `[checkpointTimestamp, sliceEndTimestamp]`. Each extraction process keeps its own copy of these fields: `logExtractionState` for single and priority, `nonPriorityLogExtractionState` for non-priority.

`checkpointTimestamp` is applied as an inclusive lower bound:
```
@timestamp >= TO_DATETIME(checkpointTimestamp)
```

The base time-window filter also uses `@timestamp >= fromDateISO` (inclusive). After the first outer-loop iteration, `checkpointTimestamp` tightens this bound to the previously completed slice end.

The boundary is inclusive, which means the slice-end document is re-processed on the next iteration. This is safe because all aggregations (`TOP`, `LAST`, `MIN`, `MV_UNION`) are idempotent.

---

## Happy path: single log page, single entity page

All logs fit in one slice; all entities fit in one page.

```mermaid
sequenceDiagram
    participant C as Client
    participant ES as Elasticsearch
    C->>ES: probe(from ≤ @ts ≤ to) → total<scaledLimit
    Note over C: isLastPage=true (partial page), slice end = to
    C->>ES: extract(from ≤ @ts ≤ to) → N entities
    C->>ES: ingest(entities)
    Note over C: done — clear all state, set lastExecutionTimestamp=to
```

---

## Happy path: multiple log pages, one entity page each

Logs exceed `maxLogsPerPage`. Each slice produces fewer than `docsLimit` entities.

```mermaid
sequenceDiagram
    participant C as Client
    participant ES as Elasticsearch

    C->>ES: probe(from ≤ @ts ≤ to) → end=T1, total=scaledLimit
    Note over C: full page → isLastPage=false, loop continues
    C->>ES: extract(from ≤ @ts ≤ T1) → entities
    C->>ES: ingest
    Note over C: advance checkpointTimestamp=T1

    C->>ES: probe(@ts≥T1, @ts≤to) → total<scaledLimit
    Note over C: partial page → isLastPage=true, slice end = to
    C->>ES: extract(@ts≥T1, @ts≤to) → entities
    C->>ES: ingest
    Note over C: done
```

After each slice, `checkpointTimestamp` advances to the slice end (`@timestamp >= T`). The slice-end doc may be re-processed on the next probe, but aggregations are idempotent so this is safe.

---

## Happy path: multiple log pages, multiple entity pages

Entity count within a slice exceeds `docsLimit`, requiring inner iterations. State is persisted after each entity page in case of interruption.

```mermaid
sequenceDiagram
    participant C as Client
    participant ES as Elasticsearch

    C->>ES: probe(from ≤ @ts ≤ to) → end=T1, total=scaledLimit
    Note over C: full page → isLastPage=false

    loop inner — entity pages
        C->>ES: extract(from ≤ @ts ≤ T1, id > entityCursor) → docsLimit entities
        C->>ES: ingest
        Note over C: persist: checkpointTimestamp=from, paginationId=Ep, sliceEndTimestamp=T1
    end

    Note over C: slice done: checkpointTimestamp=T1, clear paginationId, sliceEndTimestamp, sliceSamplingRate
    C->>ES: probe(@ts≥T1, @ts≤to) → next slice...
```

If the process crashes mid inner-loop, `paginationId` and `sliceEndTimestamp` are set in the saved state. The next run enters recovery (see below).

---

## Lagging environment: multiple sub-windows in one run

When `effectiveWindowEnd - fromDateISO > maxTimeWindowSize + GRACE_PERIOD`, the time range is processed as a sequence of capped sub-windows within a single `extractLogs` run. Each sub-window runs the existing slice/entity loops to completion. Persistence between sub-windows is whatever the inner outer-loop already wrote (per-slice `checkpointTimestamp`); no extra checkpoint round-trip is added.

```mermaid
sequenceDiagram
    participant C as Client
    participant ES as Elasticsearch
    Note over C: fromDateISO=T0, effectiveEnd=T0+15m, cap=5m

    rect rgb(240, 240, 240)
    Note over C: sub-window 1: [T0, T0+5m]
    C->>ES: probe → slice end, then extract + ingest entities
    Note over C: per-slice persistence: checkpointTimestamp = lastSliceEnd_ts
    end

    rect rgb(240, 240, 240)
    Note over C: sub-window 2: [T0+5m, T0+10m] (in-memory advance)
    C->>ES: probe → slice end, then extract + ingest entities
    end

    rect rgb(240, 240, 240)
    Note over C: sub-window 3: [T0+10m, T0+15m] (effective end — not capped)
    C->>ES: probe → slice end, then extract + ingest entities
    end

    Note over C: final cleanup: clear all cursors, set lastExecutionTimestamp = T0+15m
```

If the process is aborted between sub-windows, recovery resumes from the last persisted slice end (`checkpointTimestamp` set by the inner outer-loop after the most recently completed slice) — not from a sub-window boundary. The next run re-establishes its own sub-window cap from that resume point.

---

## Lag cutoff circuit breaker

When queries are consistently slow (e.g., large index, high ingest rate, under-sized ES cluster), each run may process less wall-clock data than real-time advances. The engine falls progressively further behind `now - delay`. Sub-window capping bounds per-query cost but does not help catchup — it just slices an ever-growing backlog into fixed-size pieces.

The lag cutoff is a circuit breaker applied **before** the sub-window loop begins. If the computed `fromDateISO` is more than `1.5 × lookbackPeriod` before `effectiveWindowEnd`, the engine is so far behind that it cannot catch up. Rather than continuing to work through stale data, the window start is reset to `effectiveWindowEnd - frequency` — a single, frequency-sized slice of recent data. `frequency` is the merged per-type value, so this is 1m for user and host, 10m for service and 30m for generic by default.

| Condition | Action |
|-----------|--------|
| `lag ≤ 1.5 × lookbackPeriod` | Normal operation; window unchanged. |
| `lag > 1.5 × lookbackPeriod` | `fromDateISO` reset to `effectiveWindowEnd - frequency`; skipped range dropped; WARN logged. |

After the cycle, the checkpoint is persisted at or near the frequency-sized window's end. The next run starts from there, naturally within the real-time window.

The WARN log includes: original `from`, new `from`, `effectiveEnd`, `lagMs`, and `droppedMs` for observability.

```mermaid
sequenceDiagram
    participant C as Client
    participant ES as Elasticsearch
    Note over C: fromDateISO=T0 (far in the past), effectiveEnd=T_end
    Note over C: lag = T_end - T0 > 1.5 × lookbackPeriod
    Note over C: WARN logged — resetting fromDateISO to T_end - frequency
    Note over C: fromDateISO = T_end - frequency (recent slice)
    C->>ES: probe(from=T_end-freq, to=T_end) → slice end, then extract + ingest
    Note over C: checkpoint persisted near T_end — next run is current
```

**What is dropped**: all data between the original `fromDateISO` and `effectiveWindowEnd - frequency`. This is an explicit trade-off: maintaining real-time coverage is preferred over eventually processing old backlog data that would never catch up anyway.

**Manual override runs are exempt**: `specificWindow` / `windowOverride` calls supply explicit bounds and bypass the cutoff entirely (same as the sub-window cap).

---

## Recovery

A crash mid-entity-page leaves the following state on disk:

| Field | Value | Meaning |
|-------|-------|---------|
| `checkpointTimestamp` | `T_start` | Start of the interrupted slice; becomes `fromDateISO` on the next run |
| `paginationId` | `E_ent` | Untyped ID of the last ingested entity |
| `sliceEndTimestamp` | `T1` | Pinned end of the interrupted slice |
| `sliceSamplingRate` | `r` or `null` | Pinned extraction sampling rate of the interrupted slice |

On the next run `fromDateISO = T_start`. `resolveMidSliceResume` returns the entity cursor, the pinned slice end and the pinned rate.

```mermaid
sequenceDiagram
    participant C as Client (recovery)
    participant ES as Elasticsearch

    Note over C: fromDateISO=T_start, paginationId=E_ent, sliceEndTimestamp=T1
    Note over C: first iteration: probe skipped, slice bounds [T_start, T1] reused

    loop remaining entity pages
        C->>ES: extract(@ts ≥ T_start, @ts ≤ T1, id > E_ent, SAMPLE r if set)
        C->>ES: ingest
    end

    Note over C: slice done: continues as normal from checkpointTimestamp=T1
```

The probe is skipped on purpose. It samples, so a new probe could return a different slice end. Resuming the id cursor against a different end would lose the logs of already-paged entities between the old and the new end. The resumed slice does not count against this run's `maxLogsPerWindow` budget, since the interrupted run already counted it.

If `paginationId` is set but `sliceEndTimestamp` is not, the cursor is discarded with a `warn` log and the slice is processed again from `checkpointTimestamp`. Upserts are idempotent, so this is safe.

A crash *between* sub-windows is indistinguishable from a crash at a slice boundary: the most recently persisted state is `checkpointTimestamp = lastSliceEnd_ts` (from the inner outer-loop's per-slice `advanceEngineStateAfterLogPageCompletes`). The next run reads that as `fromDateISO` and re-establishes the sub-window cap from there — re-fetching the slice-boundary doc itself, which is harmless under the idempotent aggregations (`TOP`, `LAST`, `MIN`, `MV_UNION`).

---

## Edge cases

### Cap interaction with `specificWindow` / `windowOverride`

When a manual window is supplied (admin-triggered API call), the sub-window cap is bypassed and the supplied bounds are processed in a single pass via the existing slice/entity loops. State is not advanced — the user explicitly picked the bounds, and we do not silently shorten or shift them.

Mid-slice recovery state is also ignored. It describes a slice of whichever window the scheduled run was working through, so resuming into it would extract those bounds instead of the ones the caller asked for. A manual run starts from its own `fromDateISO` and resolves its own sampling rate.

### Timestamp collision at a slice boundary

The log-slice cursor is timestamp-only (`@timestamp >= T`). Documents sharing the same millisecond are processed in undefined order, and the slice boundary is inclusive so the slice-end document is re-processed on the next iteration. Re-processing is safe because all aggregations (`TOP`, `LAST`, `MIN`, `MV_UNION`) are idempotent.

**Timestamp stall detection**: If about `maxLogsPerPage` or more documents share a single millisecond, the sampled probe saturates its scaled limit inside that millisecond. Successive slices would then all end at the same timestamp and the outer loop would make no progress. The client detects this condition (same slice-end timestamp as the previous slice start, saturated page) and bumps the cursor forward by 1ms without running entity extraction, emitting a `warn` log. Documents at the surplus millisecond beyond `maxLogsPerPage` are dropped.

```mermaid
sequenceDiagram
    participant C as Client
    participant ES as Elasticsearch

    Note over C: checkpointTimestamp=T (from previous iteration)
    C->>ES: probe(@ts≥T) → end=T again (same ms!), total=scaledLimit
    Note over C: stall detected — extraction skipped, bump checkpointTimestamp to T+1ms, log warn
    Note over C: checkpointTimestamp = T+1ms — advances past the congested millisecond
    C->>ES: probe(@ts≥T+1ms) → next slice or empty
```

### Full page (`total_logs == scaledLimit`)

`scaledLimit` is `round(maxLogsPerPage × p)`, the probe `LIMIT`. When the probe returns `total_logs == scaledLimit` the slice is marked `isLastPage = false` — a full page means more documents may follow. Only a partial page (`total_logs < scaledLimit`) signals the last slice. Because `total_logs` is `COUNT(*)` computed **after** the `LIMIT`, it never exceeds `scaledLimit`.

A sampled probe can return 0 rows for a window that still has a few logs. So when sampling is active (`p < 1`), an empty probe still runs one final extraction up to `toDateISO`. Only an unsampled empty probe (`p = 1`) stops the loop right away.

---

## Volume cap

Two independent knobs bound how much work a single run does:

| Knob | Purpose |
|------|---------|
| `maxLogsPerPage` | Upper bound on raw log docs in **one slice** (probe `LIMIT` is `round(maxLogsPerPage × p)` sampled rows). Capped at `maxLogsPerWindow` when the cap is enabled. Scaled by `1 / rate` when extraction sampling is active, so the slice retains about this many rows rather than this many raw logs, see [Slice scaling](#slice-scaling). |
| `maxLogsPerWindow` | Upper bound on raw log docs across **the entire run**. 0 = disabled. |

### Why logs, not entities

`maxLogsPerWindow` caps **raw log documents scanned**, not entity rows produced. Entities are aggregated outputs (one entity per unique `entity.id`) and can be far fewer than the logs they summarise. Capping on entities would allow unbounded log scanning, which is what operators want to prevent.

### How the cap is computed

After each probe the slice's log count is derived and accumulated:

```
sliceLogCount = round(probe.total_logs / p)   // estimate of the real slice size
totalLogs    += samplingRate ? ceil(sliceLogCount × samplingRate) : sliceLogCount
                                              // runs across all slices in the window
```

The cap fires **after** the slice's entity pages are ingested and state is persisted:

```
if maxLogsPerWindow > 0 && totalLogs >= maxLogsPerWindow:
    logsCapApplied = true
    break
```

This ensures every slice that starts is fully processed before stopping.

```mermaid
sequenceDiagram
    participant C as Client
    participant ES as Elasticsearch

    C->>ES: probe → total_logs=5, sliceEnd=T1
    Note over C: sliceLogCount=round(5 / p), totalLogs+=sliceLogCount
    C->>ES: extract slice → entities
    C->>ES: ingest + persist cursor
    Note over C: totalLogs >= maxLogsPerWindow? → cap fires, break

    alt maxLogsPerWindowCapBehavior = defer
        Note over C: lastSearchTimestamp = T1 (resume point)
    else maxLogsPerWindowCapBehavior = drop
        Note over C: lastSearchTimestamp = toDateISO (skip remainder)
    end
```

### Across sub-windows (lagging environments)

When the time range is split into sub-windows (see [Lagging environment](#lagging-environment-multiple-sub-windows-in-one-run)), the remaining budget shrinks across sub-windows:

```
remainingCap = maxLogsPerWindow - totalLogsAcrossSubWindows
```

Each sub-window receives `remainingCap` as its own `maxLogsPerWindow`. The cap fires in the first sub-window that exhausts the budget.

### Defer vs drop on cap

| `maxLogsPerWindowCapBehavior` | `lastSearchTimestamp` returned | Next run behaviour |
|---|---|---|
| `defer` | Slice end where cap fired | Resumes from cursor; processes remaining logs |
| `drop` | `toDateISO` (window end) | Cursor advances past uncapped logs; they are skipped |

Default per extraction process (`DEFAULT_CONFIG_BY_MODE` in `domain/config/merge_config.ts`):

| Process | Default | Why |
|---|---|---|
| `single` (dual-process flag off) | `drop` | Code default, unchanged behaviour |
| `priority` | `defer` | No intentional loss of identity records; falls behind under load, then catches up |
| `nonPriority` | `drop` | Best-effort over high volume; stays current |

For non-priority, `maxLogsPerWindowCapBehavior` is not read from the store-wide or per-type config — only `nonPriorityLogExtractionConfig` can set it (`NON_PRIORITY_EXCLUSIVE_FIELDS`). The other volume fields (`maxLogsPerPage`, `maxTimeWindowSize`, `maxLogsPerWindow`, `docsLimit`) are shared: they're inherited from the store-wide or per-type config the same way `frequency` is, and `nonPriorityLogExtractionConfig` remains available to give non-priority a different value when that's wanted.

### Disabling the cap

`maxLogsPerWindow = 0` disables the cap entirely — the per-slice check is skipped and the run processes all logs in the window.

---

## Non-priority adaptive sampling

With the dual-process flag on, the non-priority process of an entity type that supports sampling (today only `user`) adds `| SAMPLE rate` to the extraction query, right after the source filter. Single and priority never sample the extraction query. At `rate = 1` no `SAMPLE` stage is emitted, so the query is the same as without sampling.

The rate is resolved once per run in `sampling.ts`, from the probe values the loop already has (no extra queries):

```
estimatedRemaining = sliceLogCount + sliceDensity × (windowEnd - sliceEnd)
remainingBudget    = maxLogsPerWindow - scannedLogs
rate               = clamp(remainingBudget / estimatedRemaining, MIN_SAMPLING_RATE, 1)
```

- The budget is the process's **effective configured** `maxLogsPerWindow`, resolved through the same merge stack the hard cap uses. Raising or lowering it moves both the trigger and the rate together.
- `MIN_SAMPLING_RATE` is `0.1`. At very high volume the budget still runs out and the cap fires as usual.
- A `samplingRate` in `nonPriorityLogExtractionConfig` replaces the computed rate, whatever the volume. Because it needs no probe to be known, it also skips the base probe described below.
- The budget counts processed volume (`ceil(sliceLogCount × rate)`), so a fixed budget covers the whole window instead of only its start.
- The rate of an in-flight slice is pinned in `sliceSamplingRate`, see [Recovery](#recovery).

### Slice scaling

`maxLogsPerPage` sizes a slice in **raw** logs, but the budget it feeds counts **retained** rows. A slice sampled at `rate` therefore spends only that fraction of the budget, and the window is covered in `1 / rate` times more slices than it needs - each paying for its own probe, extraction query, ingest and refresh.

When a rate below `1` is in effect, the raw target is scaled so the slice retains about `maxLogsPerPage` rows whatever the rate is, and slice count stops depending on the rate:

```
sliceRawTarget = clamp(maxLogsPerPage / rate, maxLogsPerWindow / rate)
```

The cap is converted into the same raw denomination before clamping. Comparing a scaled raw target against a retained-row budget would clamp it straight back down.

Because the rate comes from the probe but is needed to size the slice, the **first slice of a run is probed twice**: once at the base page size to resolve the rate, then again at the scaled size to redraw the boundary that rate implies. Only the second boundary becomes a slice. Every later slice is probed once and reuses the rate.

The rate is **pinned for the run** rather than recomputed per slice: it both sizes the slice and samples it, so a slice sized for one rate and sampled at another would not retain what the budget expects. One consequence is that sampling density is uniform across the window instead of climbing toward its end, and a run whose first slice underestimates density has no later slice to lower the rate - the cap fires sooner instead.

Scaling applies only where a rate below `1` is in effect, so single and priority probe once per slice at the base page size, exactly as they did before.
