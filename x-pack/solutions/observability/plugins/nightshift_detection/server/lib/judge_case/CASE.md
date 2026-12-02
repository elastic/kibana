# The judge's case

The case is what the judge reads to decide on one signal: join an open event, open a new event, or
open a new episode of a closed one. This file is the base every change to the case starts from: what
a case must have, what each part is for, and the rules a new field has to follow.

## What a case must have

| Part | Purpose |
| --- | --- |
| `kind` | What is being decided: `new_event`, `join` or `new_episode`. |
| `signal` | The claim: what detection found, as the judge needs to read it. |
| `evidence` | What the case adds to the claim: what was read, at the time of the case, that the signal cannot say. |
| `candidates` | `join` only. The open events the signal might belong to, each with its relation, score and reasons. Absent when empty. |
| `closed_event` | `new_episode` only. The closed event the signal might reopen. |

`diagnostics` (what was left out, evidence not read, the size budget) is returned beside the case for
the replay and the UI. The judge does not read it.

## What each part is for

### `signal`

The signal states the claim. It answers: what is watched, about what, what was found, how large, as of
when.

| Field | Purpose |
| --- | --- |
| `title`, `description`, `importance` | What is watched: the indicator, and how much it matters. |
| `entity` | What the claim is about (a service, a source). |
| `status`, `as_of` | The verdict of the check, and the end of the minute it was judged on. |
| `severity` | Only when the signal has one. |
| `measure` | The value the check produced: `value`, its `unit`, and its `meaning` in the strategy's words. |
| `strategy`, `details` | How the strategy reached the claim. `details` is the strategy's own, so its fields differ by check (`unusual_minute` and `lasting_rise` carry different ones), and the judge reads `check` first. `details.ki_id` and `details.linked_feature_ids` stay: the judge's tools take them. |

Not in the signal: the engine's `data` envelope, ids, fingerprints, scheduled times, and the query
(it is `evidence[0].query`).

### `evidence`

Evidence corroborates or refutes the claim. It must add what the signal cannot say. A count the
signal already holds is not evidence.

Each item has an `id` (`E1` is the signal's own query, `E2` onward are members of candidate or closed
events) and the `query` as run. A found item has no `result`; the others say what happened:

| Item | Meaning | Fields |
| --- | --- | --- |
| A series | The query returned a time series. It adds what the signal cannot: when the level held, where it peaked, where it ended. | `from`, `to`, `nonzero_row_ranges`, `ranges_omitted`, `last_row_value` |
| Any other found item | The query returned rows. The item is a pointer: the judge reads the rows with a tool, by `id`. | none |
| `result: 'empty'` | The query ran and returned nothing to read. | none |
| `result: 'error'` | The query failed, timed out or was aborted. | `reason`, `message` |
| `result: 'skipped'` | The query was not read, for the run's query cap or the case's size. | `reason` |

`empty`, `error` and `skipped` are the absence of evidence, never a refutation.

## Rules for a field

1. **A field answers a question the judge asks.** A field no decision reads is removed. Alerts and notes
   were removed because nothing produced them.
2. **Say a thing once.** The query appears once. A value that the signal holds is not repeated in
   evidence.
3. **The signal claims, evidence corroborates.** A new evidence shape has to say what it adds that the
   signal does not.
4. **The case is bounded by what it is, not by cutting.** Its size does not grow with the width of a
   source or the length of a result. The case never holds row values or column names; the judge reads
   rows with a tool, by evidence id, from the run's reader, with no second query.
5. **Describe what was read, not what happened.** Series fields describe the rows read between `from`
   and `to`, not the incident. No field claims an onset: the rule's `since` is its level change.
6. **Do not parse the query.** It runs as stored, with one limit appended. The shape of the result,
   decided by the ES|QL column types and not by field names or values, decides what an item is.
7. **Producer fields stay as the producer wrote them.** The signal view is a denylist: a strategy's
   fields pass through, and a field is dropped only when it is engine bookkeeping. No field name of a
   source is special.
8. **Names say what the value is.** Units and what a value counts are fields (`measure.meaning`), not
   assumptions.
9. **Nothing in the case tells the judge what to conclude.**
10. **Change by adding.** A new kind of evidence is a new set of fields on the item, decided by the
    result's shape, and the existing ones keep their meaning. A field is removed when nothing reads it.

## Examples

Both come from a replay of stored Known failures signals. A `new_event` case has no `candidates` and
no `closed_event`.

### A series: a lasting rise

The signal claims a rise that holds since 09:12. The evidence adds the shape inside the window: a
small range early on, a long range ending at 09:24 with its peak at 09:12, and 0 at the last row.

```json
{
  "kind": "new_event",
  "signal": {
    "title": "Application Error Logs",
    "description": "Finds events explicitly logged at ERROR severity across the observed services, providing direct evidence for investigation of failing requests and unavailable dependencies.",
    "importance": 60,
    "entity": { "type": "source", "name": "All logs" },
    "status": "breached",
    "as_of": "2026-12-02T09:29:00.000Z",
    "measure": {
      "value": 2205,
      "unit": "count",
      "meaning": "median matches per minute over the last 15 minutes"
    },
    "strategy": "known_failures",
    "details": {
      "p_value": 0.000571021014154542,
      "minutes_before_change": 71,
      "min_rise": 33.645207682521445,
      "ki_id": "9ce42a99-21ce-4e6a-83d4-296d59215ff8",
      "change_type": "trend_change",
      "check": "lasting_rise",
      "normal_level": 1131,
      "linked_feature_ids": ["dataset_analysis", "error_logs"],
      "rise": 1275,
      "level_after_change": 2406,
      "since": "2026-12-02T09:12:00.000Z"
    }
  },
  "evidence": [
    {
      "id": "E1",
      "query": "SET project_routing=\"_alias:*\";\nFROM $.nightshift.sources.default.all-logs\n| WHERE log.level == \"ERROR\"\n| WHERE @timestamp >= \"2026-12-02T08:12:00.000Z\" AND @timestamp < \"2026-12-02T09:29:00.000Z\"\n| STATS matches = COUNT(*) BY period = BUCKET(@timestamp, 1 minutes, \"2026-12-02T08:12:00.000Z\", \"2026-12-02T09:29:00.000Z\", {\"include_empty_buckets\": true})\n| SORT period",
      "from": "2026-12-02T08:12:00.000Z",
      "to": "2026-12-02T09:28:00.000Z",
      "nonzero_row_ranges": [
        {
          "from": "2026-12-02T08:16:00.000Z",
          "to": "2026-12-02T08:18:00.000Z",
          "peak_value": 714,
          "peak_at": "2026-12-02T08:17:00.000Z"
        },
        {
          "from": "2026-12-02T08:25:00.000Z",
          "to": "2026-12-02T09:24:00.000Z",
          "peak_value": 4587,
          "peak_at": "2026-12-02T09:12:00.000Z"
        }
      ],
      "last_row_value": 0
    }
  ]
}
```

### Documents: an unusual minute

The signal claims that one minute is unusual against the hour before it. The evidence is a pointer to
the matching lines, which the judge reads with a tool, by `E1`.

```json
{
  "kind": "new_event",
  "signal": {
    "title": "Edge Dependency Failure",
    "description": "Detects edge-service logs marking a downstream dependency as failed. Investigate the named dependency and HTTP response; observed evidence includes checkout returning HTTP 503 Service Unavailable.",
    "importance": 75,
    "entity": { "type": "service", "name": "edge" },
    "status": "breached",
    "as_of": "2026-12-02T09:25:00.000Z",
    "measure": { "value": 61, "unit": "count", "meaning": "matches in the minute" },
    "strategy": "known_failures",
    "details": {
      "ki_id": "9ae89320-81f4-49c2-bd79-21f314bee573",
      "threshold": 3,
      "check": "unusual_minute",
      "normal_level": 539.5,
      "baseline": {
        "mad": 245,
        "median": 539.5,
        "std_dev": 313.66332623088437,
        "mean": 599.5333333333333
      },
      "linked_feature_ids": ["edge", "edge-checkout-http", "dataset_analysis"],
      "minute": "2026-12-02T09:24:00.000Z",
      "source_title": "All logs"
    }
  },
  "evidence": [
    {
      "id": "E1",
      "query": "SET project_routing=\"_alias:*\";\nFROM $.nightshift.sources.default.all-logs\n| WHERE service.name == \"edge\" AND MATCH_PHRASE(body.text, \"dependency failed\")\n| WHERE @timestamp >= \"2026-12-02T09:24:00.000Z\" AND @timestamp < \"2026-12-02T09:25:00.000Z\"\n| SORT @timestamp DESC\n| LIMIT 100"
    }
  ]
}
```

## Not in the case yet

- What the matching documents say (message categories, a sample message). Document evidence is a
  pointer until a producer adds it.
- An onset, which needs a history evidence over a longer period.
