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

Calls of the route, timing the whole HTTP call (the probe included), median of 5, one variant after
the other on an idle machine. `maxIdentities` is passed to force a slice (1,000) or to forbid one
(10,000,000).

Data: `storefront-web`, the largest application of the local synthtrace data
(`digital_experience_browser`, scale 1): about 112,000 events and 2,300 sessions over 5.5 hours,
1,100 people, on one local node. The steps are the application's most frequent click selectors,
so every step has events; steps 7 to 10 find no one.

| Steps | Count by | Exact | Sliced to 1 / 2 |
| --- | --- | --- | --- |
| 3 | session | 55 ms | 52 ms |
| 3 | user | 67 ms | 67 ms |
| 6 | session | 77 ms | 67 ms |
| 6 | user | 109 ms | 101 ms |
| 10 | session | 186 ms | 162 ms |
| 10 | user | 283 ms | 284 ms |

What this shows:

- **The steps cost more than the events at this size**: ten steps take three to four times as long
  as three, because each later step adds an `INLINE STATS` over the events.
- **Counting people costs more than counting sessions**, by 20% to 50%, for the identity
  resolution; and it is the one that a slice does not make cheaper, as its events are all read.
- **A slice of a count of sessions saves up to 15%** here, and nothing for a person. A slice has to
  pay for the probe, so with few events it is not worth it.
- **The estimate follows the exact count**: at a half, the first step's 1,147 sessions are read as
  1,072 (−6.5%) and 1,104 people as 1,084 (−1.8%). A sample of a few hundred identities is noisy;
  a larger one is not.

## What is not measured

The issue asks for 24 hours and 7 days at 3, 6 and 10 steps, exact and sampled. The local data is
5.5 hours long, so a 24 hour range reads all of it and a 7 day range is the same read: only the
5.5 hour column above is a measurement. If a read grows with the events it scans, 24 hours of this
application would take about 4 times the time above and 7 days about 30 times. That is an
assumption to replace with a run on that much data, not a result.

`DEFAULT_FUNNEL_MAX_IDENTITIES` (100,000) is therefore a provisional value: it keeps the counts
exact for all but the largest applications' longest ranges, and the response says when it does not.
