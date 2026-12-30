# Funnels: query performance

What a funnel read costs Elasticsearch, how it was measured, and what sets the limit above which
the counts are estimated from a share of the identities (`maxIdentities`). The model is in the
plugin README ("Funnels"); the query is in `funnel_query.ts`, the reads and the sampling in
`get_funnel.ts`.

## What a read does

1. **Probe**: the identities in a 256th of them (`PROBE_SLICE`), to judge how many there are.
   `funnelProbeQuery` is the funnel's events up to the identity, then one `COUNT_DISTINCT`.
2. **Funnel**: `funnelQuery`, one ES|QL query, over all the identities, or over the slice that
   holds about `maxIdentities` of them (`sliceFor`).

A count of sessions takes its slice from the session id (`session.id < bound`), which is an index
lookup: the events of the other sessions are never read. A person or an attribute value is taken by
the hash of the identity, and that is known only after the events of a session have been read (a
person is named by any event of their session), so the events are read either way and the saving
is in the steps that follow.

## Measuring

Calls of the route, timing the whole HTTP call (the probe included), median of 3 runs (5 for 24
hours), one variant after the other on an idle machine. `maxIdentities` is passed to force a slice
or to forbid one (10,000,000).

Data: `storefront-web`, the largest application of the synthtrace `digital_experience_browser`
scenario at scale 1, on one local node with about 8.9 million EDOT Browser events for 7 days:
about 33,000 sessions and 24,000 people in the 7 days, and 2,400 sessions and 2,300 people in the
24 hours (the data has a gap, so the last day holds 15 hours of it). The steps are the application's
most frequent click selectors; most of the last steps are reached by no one, which is the usual
shape of a funnel.

### 7 days

| Steps | Count by | Exact | 1 / 2 | 1 / 8 (sessions), 1 / 4 (people) |
| --- | --- | --- | --- | --- |
| 3 | session | 318 ms | 238 ms | 159 ms |
| 3 | user | 629 ms | 628 ms (not sliced) | 597 ms |
| 6 | session | 742 ms | 519 ms | 296 ms |
| 6 | user | 1,234 ms | 1,239 ms | 1,077 ms |
| 10 | session | 1,726 ms | 1,147 ms | 597 ms |
| 10 | user | 2,569 ms | 2,522 ms | 1,918 ms |

### 24 hours

| Steps | Count by | Exact | 1 / 4 |
| --- | --- | --- | --- |
| 3 | session | 99 ms | 94 ms |
| 3 | user | 144 ms | 155 ms |
| 6 | session | 164 ms | 148 ms |
| 6 | user | 234 ms | 230 ms |
| 10 | session | 344 ms | 280 ms |
| 10 | user | 509 ms | 479 ms |

### What this shows

- **The steps are most of the cost**: ten steps take three and a half to five times as long as three, because
  each later step adds an `INLINE STATS` over the events.
- **Counting people costs 1.5 to 2 times counting sessions**, for the identity resolution.
- **A slice makes a count of sessions much cheaper**: a 1 / 8 slice takes a third of the time at
  ten steps over 7 days, as its index lookup leaves seven eighths of the events unread. For
  people it saves at most a quarter, since the events are read before the identity is known.
- **Below a few thousand identities a slice does not pay**: it adds the probe's round trip and
  saves nothing (24 hours: 94 to 99 ms for three steps by session, and slower by people).
- **The estimate follows the exact count**, over 7 days: the first step's 33,052 sessions are read
  as 33,238 at a half (+0.6%) and 32,984 at an eighth (−0.2%), and its 24,084 people as 24,516
  (+1.8%) at a half and 24,192 (+0.4%) at a quarter. The last steps, reached by a few hundred, are
  noisier: 1,394 sessions read as 1,418 and 1,320 (+1.7%, −5.3%).

## The limit

Exact ten step counts of 24,000 people over 7 days take about 2.6 s, and the cost grows with the
identities and the events read, so `DEFAULT_FUNNEL_MAX_IDENTITIES` is 50,000: the worst exact read
(ten steps, by person) is then a few seconds, and an application bigger than that is estimated
from 1 / 2 or less, with the errors above. A request that needs the exact count of a larger one
can ask for more (`maxIdentities`, at most 10,000,000) and wait for it.

## Not covered

One application and one node. The slice of a person is not a lookup, and a funnel that gave the
identity earlier (for instance by the user id on every event) could use the same lookup as the
sessions; that has not been tried.
