# Session summaries: query performance

What the session summaries task costs Elasticsearch, what was measured to get there, and what was
tried and dropped. The design itself is in the plugin README ("Sessions" and "Summary query"); the
queries are in `summary_queries.ts` and the loop in `summarize_sessions.ts`.

## Measuring a change

- **Same rows first.** Run the old and the new query on the same session ids and compare every
  column of every row. Several rewrites below were faster and wrong.
- **Ids like the task's.** The task rebuilds sessions that just had an event, so take the ids of a
  recent window (`changedSessionIdsQuery`), at most 5,000 per query (`SESSIONS_PER_QUERY`). Ids
  spread over a whole day made the `FORK` rewrite look more than twice as good on one layout.
- **Alternate the variants** and take medians of `took`, with `profile: true` for data-node CPU.
  A window wider than 5,000 ids is sampled to 5,000: ES|QL refuses statements over 1M characters,
  about 25,000 ids.
- **Task runs** are in the Task Manager event log: `.kibana-event-log-*`, `event.action: task-run`,
  `kibana.task.id: digital_experience:sessions-summaries`, `event.duration` in nanoseconds.

## Where the time goes

One summary query on a 5 minute window (3,881 sessions, 155,000 events, a single 2 GB Elastic Cloud
node), before the web vitals got their own branch:

| Part | Share |
| --- | --- |
| Per-event `EVAL`s on the data node | 55% |
| Loading field values | 24% |
| Finding the events (the `IN` terms lookup) | 14% |
| Coordinator `EVAL` (cleaning attributes) | 7% |

Taking parts out of the query one at a time: the web vitals were about 29% of it (their
`PERCENTILE`s about 8%, `TO_LOWER` about 4%), the 31 `LAST()` attribute columns about 17%, the
`seen_*` checks about 9%, and the rest (filter, grouping, counts, journey) about 45%. The time
range doesn't matter: the `session.id` lookup decides which events are read, and 2 to 24 hours of
lookback took the same time. Fetching the changed ids takes 3% to 12% of a window's query time.

## Current numbers

The vitals branch against the query before it, on a single 2 GB Elastic Cloud node (844 MB heap)
with 24 hours of synthtrace EDOT Browser data (about 1.08M events), medians of 7 runs (5 for 24 h),
identical rows:

| Window | Sessions per query | Before | Vitals branch |
| --- | --- | --- | --- |
| 1 min | 1,150 | 193 ms | 156 ms (−19%) |
| 5 min | 3,881 | 525 ms | 392 ms (−25%) |
| 1 h | 5,000 of 6,509 | 680 ms | 499 ms (−27%) |
| 24 h | 5,000 of 33,541 | 748 ms | 510 ms (−32%) |

The same deployment ran the task at:

| Load | Sessions per run | Task run |
| --- | --- | --- |
| First rebuild of 24 h | 28,104 | 12.0 s |
| Live, synthtrace scale 1 | about 30 | 0.17–0.24 s |
| Live, synthtrace scale 40 | 1,150–1,240 | 0.53–0.61 s, node at 5% CPU |

## History

Synthtrace EDOT Browser data throughout unless said otherwise. "Nx" is the synthtrace scale of a
load test.

### Why summaries at all (October to November 2026)

- **Prototype:** listing 1,200 sessions from raw events with `top_hits(100)` took 330 ms, against
  9 ms without it, and capped the list at about 264 sessions. A 7 day list took 2 ms from a summary
  index against 454 ms raw. A summary costs about 373 bytes.
- **Read side under load** (8 vCPU, 16 GB, one app, 30 days: 53.6M events, 1.14M sessions):

  | Range | Raw, 1 viewer | Summaries, 1 viewer | Raw, 100 viewers p50 | Summaries, 100 viewers p50 |
  | --- | --- | --- | --- | --- |
  | 1 h | 43 ms | 11 ms | 425 ms | 52 ms |
  | 24 h | 724 ms | 9 ms | 5.8 s | 116 ms |
  | 7 d | 3.7 s | 39 ms | 76 s | 720 ms |
  | 30 d | 12.6 s | 204 ms | about 7.5 min | 3.2 s |

  The whole Sessions page from raw events (list, KPIs and facets in one `FORK`) took 45 s at 30
  days and tripped the circuit breaker with 10 viewers. `FORK` reads its source once per branch:
  [elasticsearch#165553](https://github.com/elastic/elasticsearch/issues/165553).
- **Transform** (the first implementation, since removed in
  [#305009](https://github.com/elastic/kibana/pull/305009)): one partition summarized about 25,000
  to 28,000 events a second whatever the hardware; 16 partitions on two 16 vCPU nodes caught up
  1.47M sessions in 83 s. Under live load, ingest saturated the nodes' CPU before the transform
  did.

### The ES|QL loop (November 11, 2026)

On one 8 vCPU node with 5 hours at about 3M sessions a day (29.4M events, 625,000 sessions, about
23,000 changed sessions a minute), each variant as one sequential worker:

| | Transform | ES\|QL, literal `IN` | ES\|QL, `IN (subquery)` |
| --- | --- | --- | --- |
| Backfill of 625,000 sessions | 295 s | 99–126 s | |
| One minute of changes | 7.2–9.6 s | 2.1–2.7 s | 19–21 s |
| ES CPU per 1,000 sessions, one minute | 0.31–0.54 s | 0.14–0.21 s | 1.6–1.9 s |

- **Literal ids, not a subquery.** The subquery read 7.39M events where the literal list read
  576,000: its hash join only kicks in under 100 ids
  ([elasticsearch#165551](https://github.com/elastic/elasticsearch/issues/165551)). With the
  threshold at 10,000, 5,000 ids read 100,000 rows in 115 ms instead of 2.05M in 0.9 s.
- **[elasticsearch#165616](https://github.com/elastic/elasticsearch/pull/165616)** pushes the
  subquery down: 5,000 ids went from 194 ms to 14 ms (16 ms as literals), and a minute's rounds
  from 22–27 s to 1.7–2.3 s, on par with literals (2.0–2.5 s). The task still uses literals: a
  subquery re-aggregates the window for every batch, about 14 s at 75x against 0.6 s for one id
  fetch, and the lookup it would save is at most 3% to 12% of a window.
- **Journey with `TOP`'s output field** rather than sorting a `CONCAT` string: one minute's
  rounds went from 1.8–2.6 s to 1.6–1.9 s.

### The Task Manager task under load (November 11 to 16, 2026)

[#304848](https://github.com/elastic/kibana/pull/304848). Locally, a 5,000 session batch took
600 ms of ES|QL: a 207 KB query and a 2.7 MB, 46 column response.

On Elastic Cloud, one node, 2 GB Kibana:

| Load | Node | New sessions a minute | Run p50 / max | ES CPU avg |
| --- | --- | --- | --- | --- |
| 1 generator, scale 20 | 844 MB heap | 326 | 0.6 / 1.2 s | 2% |
| 6 generators | 844 MB heap | 6,556 | 5.1 / 6.3 s | 15% |
| 20x | 8 GB heap | 20,809 | 14.3 / 16.8 s | 35% |
| 30x | 8 GB heap | 39,844 | 22.8 / 28.2 s | 57% |
| 50x | 8 GB heap | 43,000–51,000 | 78 / 121 s, falling behind | 98–100% |

- **Event loop:** turning a 5,000 row response into summaries blocked Kibana for up to 495 ms at
  6x. Batches of 2,000 or 1,000 cut that but added 6% and 14% Elasticsearch time; mapping 500 rows
  per tick of the same 5,000 batch got it to 10 ms locally (138 ms worst on cloud). Adopted.
- **Changed ids, 75x on one 16 vCPU node:** 44 id queries of about 0.95 s took 41 s of a run,
  against 15 s for the 9 summary queries. Bucketing the ids by a SHA-256 prefix with `VALUES()`
  fetched 137,567 ids in one query and about 0.6 s instead of 28 queries and 13.4 s. Adopted
  (`IDS_PER_QUERY`).
- **Attributes cleaned once per session:** per-event `EVAL`s were about 40% of the summary query,
  field loading 39% and the terms lookup 21%. Cleaning the 30-odd attribute fields after the
  aggregation instead of on every event took 22% off, with identical rows. Adopted.
- **Concurrency**, all three fixes, on one 32 vCPU node:

  | | 16 vCPU, one query at a time, 75x | 32 vCPU, concurrency 2 |
  | --- | --- | --- |
  | New sessions a minute | about 60,800 | 73,649 (about 106M a day) |
  | Run p50 / max | 90 / 135 s, falling behind | 25.7 / 37.3 s |
  | ES CPU avg | 81% | 41% |

  At 100x (about 100,000 new sessions a minute) runs took 45.4 s p50, 53.0 s max. Changed sessions
  are about 2.2 times the new ones. Adopted as `concurrency`, default 2.
- **Two 64 GB nodes, 300,000 changed sessions a minute** (150x short sessions plus long ones of 15
  to 40 page views): concurrency 2 ran 105.6 s p50, 4 ran 76.6 s at the same CPU. 40,000 long
  sessions cost as much as 260,000 short ones. Hence a maximum of 4, and Task Manager cost tiers
  of about 50 MB per query in flight.
- **Arrow instead of JSON** responses: 951 against 984 ms in Elasticsearch, but 78 against 47 ms
  of Kibana work. Rejected.

### Data partitioning (November 12 to 18, 2026)

The summary query matches few documents spread over large segments, and ES|QL's default
`SEGMENT` partitioning hands a whole segment to one driver. On one 32 vCPU node, the
`data_partitioning: doc` pragma ran a batch in 0.54–0.68 s instead of 1.53–2.03 s, for about 1.5
times the CPU ([elasticsearch#161266](https://github.com/elastic/elasticsearch/issues/161266)).
[elasticsearch#165726](https://github.com/elastic/elasticsearch/pull/165726) picks `DOC` for such
queries: task runs at 100x went from 45 s to 31–33 s p50, with the ES|QL breaker peak rising from
about 70 to 160–190 MB; 150x then fell behind (runs from 48 to 102 s). It is now opt-in, with
`SET doc_partitioning_for_wide_rows = true`. On the small Elastic Cloud node it made no difference.

### The `FORK` query (November 18, 2026)

[#306078](https://github.com/elastic/kibana/pull/306078),
[#306059](https://github.com/elastic/kibana/issues/306059). Grouping every aggregation by page URL,
then merging per session, was the main cost; the journey became a second branch reading only page
views.

Locally, 12.1M events over 24 h, 5,000 ids spread over the day, 20 alternating runs:

| Segment layout | Before | `FORK` | Change |
| --- | --- | --- | --- |
| By host, then time (`generic`) | about 250 ms, 583 ms CPU | about 180 ms, 486 ms CPU | −25% to −30%, CPU −16% |
| By service, session, time (`browser`) | about 200 ms, 464 ms CPU | about 147 ms, 360 ms CPU | −27%, CPU −22% |

On ids of the latest hour, as the task picks them, the gain was smaller: −11% (CPU −15%) on
`generic` and −25% (CPU −22%) on `browser`. Elsewhere, on 5,000 sessions with identical rows:

| Cluster | Before | `FORK` | Change |
| --- | --- | --- | --- |
| Serverless, recent sessions | 1,734 ms, 951 ms CPU | 1,105 ms, 727 ms CPU | −36%, CPU −24% |
| Elastic Cloud, 2 GB node | 1,161 ms | 892 ms | −23%, CPU −18% |
| Same, live 1 / 2 / 5 min windows | 263 / 388 / 648 ms | 205 / 294 / 500 ms | −22% to −24% |

Writing a batch in one bulk request instead of bulks of 2,000: on serverless each bulk waits about
0.15 to 0.4 s for durability, so 8,000 summaries took 1.4 s in one bulk against 2.3 s in four.

### Web vitals in their own branch (November 19, 2026)

The five vital `CASE`s, five `PERCENTILE`s and 15 counts ran on every event, though only about 7%
of events are web vitals. A third branch reads only those: −19% to −32% (see
[Current numbers](#current-numbers)). A session without a vital has no row there, so its counts are
`COALESCE`d to 0 after the merge.

### Mobile summaries (November 19, 2026)

Locally, with 24 hours of synthtrace data: `digital_experience_browser` (1.18M events, 28,000
sessions) and `digital_experience_mobile` at scale 2 (806,000 events, 49,000 sessions), both
sorted by service, session and time, medians of 7 alternating runs, identical rows:

| Window | Browser | Mobile |
| --- | --- | --- |
| 1 h (1,032 and 2,070 sessions) | 94 ms, 129 ms CPU | 54 ms, 64 ms CPU |
| 24 h (5,000 sessions) | 295 ms, 436 ms CPU | 99 ms, 282 ms CPU |
| Rebuild of 24 h by the task | 3.06 s, 28,003 sessions | 2.65 s, 49,975 sessions |

- **Failed requests without `COALESCE`.** `COALESCE(status >= 400, false)` in the failed request
  filter made the mobile query 3x slower (307 against 96 ms, CPU 1,335 against 276 ms): the lazy
  `COALESCE` filters every column of the page for each event without a status, and mobile has
  many requests among short sessions. A filter counts null as false, so the browser rows are the
  same, and its time didn't change.
- **Data layout.** In `generic`, sorted by host and time, finding the ids of 24 hours took 129 ms
  against 36 ms sorted by service, session and time. EDOT Android and EDOT iOS write to `generic`.
- **Late crashes.** The filter on `observed_timestamp` is about 45% of the ids query's CPU (110
  against 61 ms) and noise in the summary query. Without its `COALESCE`, it costs the same.
- **`COUNT_DISTINCT(span_id)`** instead of `COUNT(*)` for the requests: about 11% CPU, no change
  in time.
- **Reconciling** rebuilds the last 24 hours every hour, about one 24 hour rebuild an hour.

### Replay events (November 26 to 27, 2026)

[#307797](https://github.com/elastic/kibana/pull/307797). Session replay writes its records (one
`elastic.replay.event` per rrweb event) to `logs-rum.replay.otel-*`, which matches `logs-*.otel-*`
and carries the session and the application of the telemetry, so the summary queries read them as
events of the session. `browserSessionEvents` now leaves them out, and keeps the one
`elastic.replay.start` record per recorded segment for `has_replay`. With synthtrace data with
replay, 86% of the events the task matched over three hours were replay events.

How to leave them out, on 24 hours of synthtrace data (1,795,781 events matched by the query's
other filters, 107,417 of them spans):

| Condition on `event_name` | Rows | Spans kept | Documents Lucene finds |
| --- | --- | --- | --- |
| None | 1,795,781 | 107,417 | 1,795,781 |
| `COALESCE(event_name, "") != ...` | 1,123,822 | 107,417 | 1,795,781 (not pushed down) |
| `event_name != ...` or `NOT LIKE` | 1,016,405 | 0 | 1,016,405 |
| `event_name IS NULL OR event_name != ...` | 1,123,822 | 107,417 | 1,123,822 |

A bare `!=` drops every span, which has no event name; `COALESCE` is right but reads every replay
document. The last one is the condition in use.

The summary query on the same ids, 20 alternating runs on 1,287 sessions, 754 of them with replay,
identical rows:

| Data | Time | CPU |
| --- | --- | --- |
| With replay | −39% | −63% to −65% |
| Without replay | +2% | +4% |

Without replay there is nothing to skip, so the condition is only overhead.

Not covered: the Overview queries. `overviewKpisQuery` filters on `event_name` only when a page
filter is set, so without one it reads every replay event: 383,000 rows against 57,000 for one
application over 3 hours, with the same results.

### Kibana memory per batch (December 3, 2026)

While it wrote, a batch held its ES|QL response, every summary, the bulk operations and the NDJSON
body the Elasticsearch client serializes from them. It now builds the body `ROWS_PER_TICK` rows at
a time and streams it (`transport.request` with a `Readable` bulk body), so a batch holds its
response and a chunk or two of body.

Peak live memory over the run's baseline, sampled every 20 ms after a forced GC (`--expose-gc`),
with Kibana's connection class (`HttpConnection`), on a laptop against a local 9.7 snapshot. Two
hours of synthtrace data at scale 10: 19,855 sessions in batches of 5,000, 6 alternating runs
each:

| Batches in flight | Before | Streamed | Run, median |
| --- | --- | --- | --- |
| 1 (concurrency 1) | 14.8–17.0 MB | 7.6–8.1 MB | 2.99 s / 2.98 s |
| 4 (concurrency 4) | 79.5–80.2 MB | 26.5–29.6 MB | 1.85 s / 1.98 s |

Both wrote the same 19,855 summaries, identical by id and source.

- What is left is mostly the parsed response, about 6.5 MB for 5,000 rows of 53 columns. Dropping
  each chunk of its rows once written gained nothing more in a prototype.
- A batch reaches 10,000 rows when applications share session ids, and memory grows with rows:
  about twice this at worst.
- The transport never retries a streamed body. A connection error fails the window, and the next
  run summarizes it again. A mapping error halfway through the body fails it the same way.
- **Session ids.** A window held every changed session id while it summarized them: 320,000 ids,
  the most a window takes, held 19.5 MB, and 2.5 MB more once split into batches. A window now
  queries an id range of `IDS_PER_QUERY` only once fewer than a round of batches is left, so it
  holds about one range (100,000 ids, 6 MB) and a round. A batch takes the ids left of a range
  with the first of the next, so rounds stay full: the same queries, in a different order.
- **Task Manager cost.** It was 50 MB per summary query in flight, which made the default of two
  `Large` and four `ExtraLarge`. It is now 10 MB for the ids and 20 MB per query, the most a
  10,000-row batch holds, so one or two are `Normal` and three or four `Large`.
- **Arrow responses** (`helpers.esql().toArrowReader()`), on the same data, with identical
  documents. Each cell decoded to what the JSON format has, so the summaries are built the same:

  | | JSON, streamed body | Arrow, read whole | Arrow, written as it arrives |
  | --- | --- | --- | --- |
  | 1 batch | 8.1–8.2 MB | 12.2–19.5 MB | 13.1–14.0 MB |
  | 4 batches | 23.0–29.6 MB | 37.8–39.7 MB | 30.3–31.5 MB |
  | Kibana CPU a run, 1 / 4 batches | 404 / 362 ms | 707 / 790 ms | 619 / 621 ms |

  The response is mostly strings, which Arrow holds as UTF-8 but the summaries need as JS strings,
  and decoding cell by cell costs more than `JSON.parse`. Dropped.

### Cross-cluster search (December 9, 2026)

The views read the remote clusters a space selects besides this one (see the README's
"Cross-cluster search"), and each cluster builds its own session summaries, so a remote cluster
adds a leg to every search instead of a second task. This is what the leg costs, on a laptop with
two local 9.7 snapshot clusters (`dx-ccs-central` with the remote `dxremote`, sniff mode,
`skip_unavailable: true`, over loopback), Kibana from the same branch against the central one. Each
cluster holds three hours of synthtrace browser data: 1,629 summaries on the central cluster, 3,329
on the remote. Median Kibana route time of 21 calls per view and mode, alternating the two modes
over three rounds after a warm-up call (the first measure ran the modes in turn and read as
faster with the remote: the order and warm-up mattered more than the leg):

| View | This cluster only | With the remote | Added |
| --- | --- | --- | --- |
| Applications list | 25 ms | 35 ms | 10 ms |
| Overview | 12 ms | 17 ms | 5 ms |
| Overview KPIs | 32 ms | 49 ms | 17 ms |
| Sessions list | 8 ms | 14 ms | 6 ms |
| Errors | 7 ms | 10 ms | 4 ms |
| Network | 7 ms | 12 ms | 5 ms |

The Sessions list counted 510 sessions on the central cluster and 1,547 with the remote.

- **Over loopback, so only the leg's own work.** A real remote adds the round-trip time between the
  clusters to every search, once per search request (the requests of a view run in parallel, so a
  view pays about one). The numbers are what to expect on top of that.
- **A cluster that is down** is skipped: a search answers with the cluster `skipped`, ES|QL with
  `is_partial: true`, and every route above kept answering with the central cluster's data, as the
  limits `allow_partial_search_results: false` and ES|QL's partial results do not turn a skipped
  cluster into an error. A cluster registered with `skip_unavailable: false` fails every search.
- **An idle remote cluster reads as not connected** in `_remote/info` until a search needs it, and
  that first search skips it while it connects (here, many minutes after a restart). The settings
  therefore filter the selected clusters by whether this cluster still has them, never by whether
  they are connected, and the status probe searches a skipped cluster once more after a second.
- **Not measured:** the summaries task reading remote raw events, which stays on the cluster it
  runs on (see the README), and real inter-cluster latency.

### Eager attribute `COALESCE` (December 15, 2026)

Cleaning each raw attribute column inside `COALESCE` (`COALESCE(CASE(TRIM(TO_STRING(raw_x)) ...))`)
kept ES|QL on `CoalesceBytesRefLazyEvaluator`, because any function argument disables the eager
evaluator. On the single final coordinator driver after the merge `STATS`, lazy `COALESCE`
filtered every column of the wide page per remaining null candidate. Cleaning each unique raw
column once into `c_raw_*` in a dedicated `EVAL` lets `COALESCE` read only plain columns and
take `CoalesceBytesRefEagerEvaluator`, then `DROP raw_*, c_raw_*` removes both sets
(elastic/rum-dev#203).

Single node, ES 9.7.0-SNAPSHOT with elasticsearch#165726, 3.4M synthetic events cloned from
synthtrace (24 h, time ordered), one segment per index, query cache off, `data_partitioning=segment`,
identical rows and 70 columns, medians of 7 wall (`took`) and 5 `profile` CPU runs.

| Layout | Ids | Wall before | Wall after | CPU before | CPU after | Final driver CPU before / after |
| --- | --- | --- | --- | --- | --- | --- |
| Old sort (host, time) | 3,170 | 422 ms | 329 ms (−22%) | 508 ms | 409 ms (−19%) | 150 / 56 ms |
| Old sort (host, time) | 5,000 | 705 ms | 575 ms (−18%) | 980 ms | 838 ms (−14%) | 238 / 91 ms |
| Session sorted | 3,170 | 403 ms | 314 ms (−22%) | | | |
| Session sorted | 5,000 | 607 ms | 476 ms (−22%) | | | |

Removing cleaning altogether gave 309 ms and 529 ms on the old sort, so the rewrite captures most
of what is available. Trimming every raw column up front while leaving `CASE` inside `COALESCE`
was slower (476 ms vs 425 ms), and dropping only `TRIM` or only `CASE` saved 10 to 18 ms
because any function argument keeps the lazy path.

On a local single-node ES 9.7.0-SNAPSHOT sandbox with synthetic OTel data (query cache off, one
segment per backing index, medians of 7 alternating unprofiled wall runs and 5 profiled CPU runs,
identical 70 browser and 38 mobile columns and rows.

| Query and synthetic dataset | Ids | Wall before / after | Total CPU before / after | Final driver CPU before / after |
| --- | --- | --- | --- | --- |
| Browser (heavy fallback, 120k events) | 3,170 | 2,447 / 797 ms (−67.4%) | 3,132 / 1,397 ms (−55.4%) | 1,910 / 192 ms (−89.9%) |
| Browser (heavy fallback, 120k events) | 5,000 | 3,753 / 1,120 ms (−70.2%) | 4,916 / 2,291 ms (−53.4%) | 3,012 / 316 ms (−89.5%) |
| Browser (primary populated, 25k events) | 5,000 | 896 / 537 ms (−40.1%) | 941 / 569 ms (−39.5%) | 530 / 165 ms (−68.9%) |
| Mobile (80k events) | 3,170 | 1,960 / 1,467 ms (−25.2%) | 2,006 / 1,503 ms (−25.1%) | 536 / 53 ms (−90.2%) |
| Mobile (80k events) | 5,000 | 3,110 / 2,322 ms (−25.3%) | 3,166 / 2,411 ms (−23.8%) | 866 / 82 ms (−90.5%) |

How much the lazy path costs depends on how many attributes fall past their first candidate. On the
primary populated dataset, the 10 attributes present on their first candidate took 0.4 to 1.5 ms
each, while `attribute_user` (80% null across 6 candidates) alone took 361.5 ms of the 373.2 ms
final `EvalOperator` (compared to 25.0 ms `CaseLazyEvaluator` + 0.7 ms
`CoalesceBytesRefEagerEvaluator` after). Not measured on a production dataset yet.

#### Dataset sweep (December 15, 2026)

The same two queries, run on synthetic datasets that differ only in where each session attribute's
value lives among its `COALESCE` candidates. Each dataset has 6,000 sessions, of which the first
5,000 are asked for: 40 events per session unless named, one segment per backing index, query
cache off, single node ES 9.7.0-SNAPSHOT, medians of 9 alternating wall runs and 5 profiled runs.
Every pair returned identical rows and columns (70 browser, 38 mobile).

| Dataset | Wall before / after | Total CPU before / after | Final driver CPU before / after |
| --- | --- | --- | --- |
| **Browser** | | | |
| Every attribute on its first candidate | 455 / 401 ms (−12%) | 799 / 749 ms (−6%) | 190 / 142 ms |
| Every attribute on its last candidate | 398 / 403 ms (+1%) | 769 / 765 ms (−1%) | 136 / 142 ms |
| Earlier candidates blank (`""`, `"null"`), value on the last | 724 / 728 ms (+1%) | 1,376 / 1,416 ms (+3%) | 155 / 172 ms |
| Mixed, realistic spread over candidates | 1,598 / 521 ms (−67%) | 2,069 / 1,004 ms (−51%) | 1,214 / 141 ms |
| Mixed, 1,000 ids | 360 / 145 ms (−60%) | 446 / 228 ms (−49%) | 247 / 29 ms |
| Mixed, 5 events per session | 1,150 / 225 ms (−80%) | 1,140 / 239 ms (−79%) | 955 / 49 ms |
| Mixed, 400 events per session | 4,767 / 3,319 ms (−30%) | 8,884 / 7,570 ms (−15%) | 1,930 / 521 ms |
| Each candidate equally likely | 2,302 / 675 ms (−71%) | 2,846 / 1,319 ms (−54%) | 1,691 / 153 ms |
| 92% of attributes missing everywhere | 2,563 / 643 ms (−75%) | 3,244 / 1,207 ms (−63%) | 2,095 / 144 ms |
| **Mobile** | | | |
| Every attribute on its first candidate | 546 / 519 ms (−5%) | 626 / 641 ms (+2%) | 42 / 33 ms |
| Every attribute on its last candidate | 483 / 487 ms (+1%) | 606 / 613 ms (+1%) | 27 / 32 ms |
| Earlier candidates blank, value on the last | 764 / 763 ms (0%) | 1,040 / 1,053 ms (+1%) | 50 / 55 ms |
| Mixed | 1,012 / 652 ms (−36%) | 1,181 / 819 ms (−31%) | 399 / 38 ms |
| Mixed, 5 events per session | 504 / 143 ms (−72%) | 522 / 163 ms (−69%) | 396 / 36 ms |
| Mixed, 400 events per session | 6,841 / 6,530 ms (−5%) | 8,650 / 8,061 ms (−7%) | 396 / 37 ms |
| 92% of attributes missing everywhere | 2,554 / 1,220 ms (−52%) | 1,505 / 843 ms (−44%) | 680 / 30 ms |

What decides the gain:

- **Only partly populated attributes.** The saving is in the final driver, and it grows with the
  number of attributes that some sessions of the batch have on a candidate and others don't. Where
  every session has its value on the same candidate, or every earlier candidate is blank, the two
  forms cost the same within run-to-run noise (about ±2%, the spread of the 9 runs).
- **Sessions per batch, not events.** The saving is about the same size per session whatever the
  events per session, so it is a larger share of short sessions (−80% at 5 events) and a smaller
  one of long sessions (−30% at 400 events, −5% for mobile, where the event scan dominates).
- **Never slower.** No dataset got slower beyond that noise, so cleaning every raw column up front
  costs nothing measurable even when no attribute needs a fallback.
- **Mobile.** Most mobile attributes have one candidate, so only user, environment and geo can
  gain. The earlier −25% (80k events) and the flat 6,000 session run differ by how many of those
  are partly populated.

These datasets are synthetic: the spread over candidates is chosen, not sampled from production.

### Session ids as a Query DSL `terms` filter (December 31, 2026)

Passing the batch's session ids as a Query DSL `filter: { terms: { ... } }` instead of an ES|QL
`WHERE ... IN (<ids>)` list keeps the statement constant size and skips analyzing and optimizing
thousands of literal AST nodes across all 7 `FORK` branches (elastic/rum-dev#269). Keeping
`attributes.session.id != ""` in `WHERE` retains `SingleValueQuery` so multi-valued documents are
still excluded (verified on a test index: `IN` = 1, bare `filter` = 2, `filter` + `!= ""` = 1).

3-node ES 9.7.0-SNAPSHOT cluster (1 pure coordinator/ingest node + 2 data nodes, 1.5 GB heap each,
496,500 synthetic OTel events + summaries across 28 shards evenly split 14/14, query cache cleared
before every run, medians of 11 alternating wall runs and 5 profiled runs, identical rows):

| Query | Terms | Wall (`IN` / `filter`) | Planning (`IN` / `filter`) | `_field_caps` | Driver CPU (`IN` / `filter`) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Browser `sessionSummaryQuery` (50 ids) | 50 | 91 / 91 ms (0%) | 46 / 43 ms | 2.3 / 2.3 ms | 21 / 25 ms |
| Browser `sessionSummaryQuery` (500 ids) | 500 | 115 / 88 ms (−24%) | 61 / 41 ms | 2.0 / 2.1 ms | 29 / 28 ms |
| Browser `sessionSummaryQuery` (1,000 ids) | 1,000 | 152 / 97 ms (−36%) | 79 / 42 ms | 1.9 / 2.0 ms | 40 / 43 ms |
| Browser `sessionSummaryQuery` (2,500 ids) | 2,500 | 297 / 144 ms (−52%) | 145 / 39 ms | 1.8 / 1.8 ms | 86 / 78 ms |
| Browser `sessionSummaryQuery` (5,000 ids) | 5,000 | 545 / 214 ms (−61%) | 256 / 39 ms | 1.9 / 1.9 ms | 160 / 169 ms |
| Browser `rawSessionCountsQuery` (5,000 ids) | 5,000 | 63 / 22 ms (−65%) | 25 / 2 ms | 0.9 / 1.2 ms | 18 / 20 ms |
| Browser `existingSessionCountsQuery` (5,000 ids) | 5,000 | 18 / 8 ms (−56%) | 8 / 2 ms | 0.7 / 1.0 ms | 4 / 4 ms |
| Mobile `mobileSessionSummaryQuery` (1,000 ids) | 2,998 | 218 / 184 ms (−16%) | 29 / 12 ms | 1.5 / 1.7 ms | 276 / 275 ms |
| Mobile `mobileSessionSummaryQuery` (5,000 ids) | 14,995 | 623 / 455 ms (−27%) | 106 / 13 ms | 1.7 / 2.5 ms | 1,382 / 1,379 ms |
| Mobile `mobileCrashGroupSummaryQuery` (5,000 ids) | 14,995 | 196 / 29 ms (−85%) | 89 / 6 ms | 1.1 / 2.1 ms | 9 / 9 ms |

Concurrent throughput over 4 distinct 5,000-session browser batches (20,000 sessions, medians of 3
alternating rounds on the 3-node cluster):

| Concurrency | `IN` | `filter` | Delta | Throughput |
| --- | ---: | ---: | ---: | --- |
| 2 | 1,395 ms | 720 ms | −48% | 14.3k → 27.8k sessions/s |
| 4 | 1,035 ms | 597 ms | −42% | 19.3k → 33.5k sessions/s |

Transport serialization of `filter` added 0 to 1.0 ms to `_field_caps` across nodes, while saving
up to 217 ms of single-threaded coordinator planning per batch (flat ~40 ms regardless of batch
size). Note: unlike ES|QL `IN` (which auto-rewrites `text` fields to `.keyword`), a Query DSL
`terms` filter queries the field directly, so `attributes.session.id` must remain mapped as `keyword`
(as in the OTel templates).

## Tried and dropped

On the 5 minute window of the Elastic Cloud node, against the `FORK` query, identical rows unless
said otherwise:

| Rewrite | Change | Why dropped |
| --- | --- | --- |
| Attributes in a fourth branch | −13% alone, −10% with the vitals branch | Each branch is its own Lucene scan of the 5,000 ids, and resource attributes are on almost every event |
| `TO_LOWER` of the vital name in its own `EVAL` | −3% | Redundant with the vitals branch |
| `SUM` of 0 and 1 instead of `COUNT(*) WHERE` | +6% | Slower |
| No `COALESCE` of `event_name` and `name` | −1% | Noise |
| Final `EVAL` trimming each value once, with a plain `COALESCE` | 0% | The coordinator `EVAL` is about 20 ms |
| No `COALESCE(…, false)` around comparisons | +2% | Noise |
| No redundant `IS NOT NULL` and `!= ""` filters | −2% | Noise |
| Coalescing a group's fields per event, before the aggregation | −5% to −9% | Not equivalent: 2% to 5% of sessions differed |
| Smaller batches (2,000, 1,000) | +6%, +14% | Chunked mapping fixed the event loop instead |
| `IN (subquery)` for the changed ids | see above | Re-aggregates the window per batch |
| Shorter lookback (2 to 12 h instead of 24 h) | 0% | The id lookup decides what is read |

Not measured yet: one `STATS` grouped by a page URL that is only set on page views, dropping the
`FORK` (estimated 5% to 15%, with the latest attributes harder to keep exact).

## In Elasticsearch

Reading the ES|QL code along the query's hot paths found these, none filed yet. They would help
without rewriting the query, but after the vitals branch each is worth a few percent at most:

- `CASE(condition, value, null)` copies its result one position at a time; it could keep the
  value block with a mask (`Block.keepMask`). The query has four of these per event.
- `LAST(value, sort)` checks every row, including those whose sort value is null, which is most of
  them for sparse attributes: 31 columns, about 17% of the query.
- A grouped `COUNT(*) WHERE` doesn't skip a page whose filter is false on every row, as the
  ungrouped one does.
- A lazy `CASE` or `COALESCE` filters every column of the page, not just those its arms read.
- Sharing the source of `FORK` branches
  ([elasticsearch#165553](https://github.com/elastic/elasticsearch/issues/165553)) would make more
  branches cheap, e.g. the attributes branch above.
