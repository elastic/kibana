# RFC: Step IO

**Status:** Implemented
**Authors:** Workflows Engine Team
**Date:** 2026-12-01

---

## Problem

A workflow execution holds every step input and output in the Kibana process. Outputs stay reachable for the rest of the run because later steps read them through `steps.<id>.output` and `variables`. On a long run, or after a resume, that set is the execution's heap.

The previous design tried to bound that heap with a background eviction loop, pins for loop sources, and a planner that decided what to fetch back from Elasticsearch. The pieces existed to answer one question: which outputs must be in memory before this node reads, and which can be dropped. Pins, deferred release, and the 500 ms eviction tick made that answer race. A value could be evicted after the plan and before the read. The read then rendered blank.

## Decision

Each execution owns a byte-bounded LRU of step outputs. The executions IO stream is the durable copy. A node does not read the LRU directly. Before the node reads, the engine loads the step IO that node needs, freezes it into a snapshot, and serves that snapshot until the node is done.

The default cache budget is 10 MB (`eviction.maxCacheSize`). An output is stored in the LRU only when it is at most `eviction.minPayloadSize` (default 10 KB). A larger output is still returned for the current read and held on the snapshot until the node finishes. It is not kept for a later node.

Inputs and outputs share the byte budget. A fitting input is cached because a loop re-reads it on later iterations. An input that does not fit is still returned for the current read and is not kept for a later node.

### Accessibility-keyed LRU

Durable identity remains the step-execution id (`executionId`). The LRU is an accessibility cache: callers pass a `contextId` built as `buildStepIoContextId(stepId, scopeStack)` — the step name plus parallel branch lineage, without foreach/while/retry attempt ids. Sequential loop iterations therefore share one cache slot; concurrent parallel branches do not.

`StepIoService` does not invent `contextId`. The LRU key is `type` + `contextId` (for example `output:${contextId}`). Entries are stamped with `executionId` so a hit is valid only for that execution. Inputs and outputs that fit are admitted.

Read order is the pending write, then the stamped cache, then the executions IO stream. A write that has not been flushed wins over the LRU. A write that arrives while a fetch is in flight wins over the stored document.

## Contract

### What is durable

`StepIoService.write({ executionId, contextId, type, value, sizeBytes? })` queues the input or output. `flush` stores it on the executions IO stream as `input:<stepExecutionId>` or `output:<stepExecutionId>`. The step document keeps those ids and does not store the payload. Workflow input and output stay on the execution document.

A fitting input or output is placed in the LRU when it is written. A flush removes it from the queue and leaves it in the LRU. A value that no longer fits is removed from the LRU.

A create that fails is not sent again. The run fails, and later steps do not run. A write that arrives during a successful create stays queued and is stored by the next batch in that flush.

On resume, step metadata is loaded and payloads are not kept. Outputs and foreach inputs come back only when a later read asks for them.

### What a node reads

`prepareContext` decides the refs (`executionId` + `contextId` from each target execution’s own `stepId` + `scopeStack`), fetches them with one `readBatch`, builds the snapshot, and drops the batch. `releaseContext` drops the snapshot. A normal node does this around the node run. A parallel branch does it around that branch. A `retry` or `continue` condition prepares the failed step's context with the condition string included, because that string is not on the failed node.

The batch is the only fetch. The snapshot is the only value the render sees. A synchronous read does not consult the LRU and does not call Elasticsearch. Predecessor `steps.<id>.input` is not part of the public step context (`StepDataSchema` is output + error only).

The target steps come from static analysis of the node and, when a handler passes one, of the condition:

- A named `steps.<id>` reference is fetched as an output.
- An ambiguous reference, such as `steps[variables.name]`, fetches every predecessor output.
- An analysis result that names nothing fetches nothing. There is no fallback that reloads every predecessor.
- `variables` on **new runs** (execution has `state.variables` directory) fetches the referenced
  variable IO docs — static keys when analysis can name them, otherwise every directory entry.
  **Legacy runs** without a directory still fetch every `data.set` output for the merge path.
  A node that does not read `variables` fetches neither.
- `foreach.item` fetches the closest foreach-iteration input (`{ item }`). `foreach.items` fetches the closest foreach step input. `steps.<id>.item` and `steps.<id>.items` fetch that named loop. A dynamic parallel has no iteration step, so its item is still `items[index]` on that step. `index` and `total` do not fetch a payload.

Literal bracket references are recognized: Liquid rewrites `steps["producer"]` to `steps.producer`, and the id extractor also reads `steps['my.produce']` when Liquid keeps the bracket form for a dotted step name. Dynamic `steps[k]` remains ambiguous and still falls back to every predecessor.

### When the cache and the snapshot disagree

The LRU can evict during a batch. Inserting one output can push another out of the cache before the batch returns. The returned map still contains every value this call resolved:

- A value that was already resident is copied before the fetch.
- A value this call inserts is recorded in the map as it is inserted.
- A pending write wins over the cache and over the document returned by the fetch.

`prepareContext` copies those objects onto the snapshot and then drops the map. The snapshot holds them until `releaseContext`. The LRU keeps an output only while it fits. Releasing the snapshot does not remove it from the LRU.

Overlapping reads of the same output can each hold the document they received until each snapshot is released. A read that copied the cached object shares that one object.

### Rendering

`getContext` returns the snapshot. A narrowed render of `steps.<id>` reads that snapshot. A narrowed render of `variables` does too: `prepareContext` drops the variables memo and rebuilds it from the batch (variable IO docs via the directory on new runs; merged `data.set` outputs on legacy runs).

Inside `foreach`, `while`, `if`, and `retry`, narrowing is skipped and the full snapshot is used.

## What this removes

The background eviction loop, read pins, loop-source pins, deferred release, and the in-memory step IO map are gone. Eviction happens when an insert exceeds the byte budget, or when a rewritten output no longer fits. There is no tick, and no flush, that can drop a value between the plan and the read.

## What this does not change

`data.set` still writes a step output blob (history/UI). On new runs it also writes per-key
variable IO docs and updates `state.variables`. Legacy variable reads still load those step
outputs when no directory exists. Variable payloads share the same LRU admit/budget rules as
other IO.

Older executions that stored a foreach or dynamic-parallel expression without the evaluated `items` list still re-evaluate that expression. New runs store `items` on the loop step's input.

## Consequences

A node pays an Elasticsearch read for the outputs its templates name, unless those values are still in the LRU or still pending. A node that names no steps pays nothing. A node whose template cannot be analyzed pays for every predecessor. An input is read from the pending queue or the IO stream, never from the LRU.

The heap bound for ordinary outputs is the cache budget, plus the snapshots of the nodes that are running, plus payloads still waiting to be flushed. A parallel fan-out holds one snapshot per in-flight branch. `data.set` outputs sit inside the cache budget.
