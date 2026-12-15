# @kbn/es-date-rounding

Client-side copy of how Elasticsearch rounds timestamps into date buckets in a time zone. Elasticsearch uses the same rounding for the `date_histogram` aggregation and for ES|QL `BUCKET` / `TBUCKET`. Use this package when Kibana needs bucket boundaries without asking Elasticsearch, for example to build a chart's time axis or to drop partial buckets.

## Usage

```ts
import {
  ianaTimeZoneOrUtc,
  nextBucketKey,
  roundToBucketKey,
  toEsqlBucketRounding,
} from '@kbn/es-date-rounding';

// The interval of an ES|QL BUCKET column, as returned by getDateHistogramMeta
const rounding = toEsqlBucketRounding('12h'); // undefined for unsupported intervals
const timeZone = ianaTimeZoneOrUtc(uiSettings.get('dateFormat:tz'));

if (rounding) {
  const key = roundToBucketKey(timestamp, rounding, timeZone); // bucket containing `timestamp`
  const next = nextBucketKey(timestamp, rounding, timeZone); // the bucket after it
}
```

## Rounding rules

`toEsqlBucketRounding` reads the interval of an ES|QL `BUCKET` / `TBUCKET` column, `<amount><unit>` with `ms`, `s`, `m`, `h`, `d`, `w`, `M` or `y`. Kibana builds it from the column's `bucket` metadata, which Elasticsearch fills with `Rounding.getInterval()`. That method reports a fixed width in the largest whole unit among days, hours, minutes and seconds, and a calendar unit by its name, so the interval is not read like a `BUCKET` literal:

- `ms`, `s`, `m` and `h` are fixed widths, aligned to multiples of the width in local time.
- `1d` is a calendar day, starting at local midnight. A fixed `24 hours` is reported as `1d` too; the two only differ around a clock change at local midnight.
- Other numbers of days are fixed widths. `7d` comes from a fixed width such as `168 hours`, aligned to the epoch; a calendar week, which `7 days` and `1 week` give, is reported as `1w`.
- `1w` is a calendar ISO week starting on Monday. Week multiples are never reported.
- Months and years are calendar units. Multiples such as `3M` or `2y` are counted from January of year 1, not from the Unix epoch, so `2y` buckets start on odd years. A quarter is reported as `(1, quarter)`, which Kibana turns into `3M`.

The `date_histogram` aggregation rounds the same way, but an interval string alone doesn't say which rounding it gets. In DSL the parameter the interval goes into decides:

| Interval | ES\|QL `BUCKET` column and `toEsqlBucketRounding` | DSL `date_histogram` |
| --- | --- | --- |
| `1d` | Calendar day | `calendar_interval: 1d` is a calendar day; `fixed_interval: 1d` is a fixed 24-hour width |
| `3M` | Three calendar months, counted from January of year 1 | Not accepted: `calendar_interval` only takes single units such as `1M` |

So for a DSL interval, build the `DateRounding` from the parameter instead of calling `toEsqlBucketRounding`. For example, use `{ kind: 'calendar', unit: 'day', amount: 1 }` for `calendar_interval: 1d` and `{ kind: 'fixed', widthMs: 86_400_000 }` for `fixed_interval: 1d`. `DateRounding` covers `fixed_interval` in `ms`, `s`, `m`, `h` or `d` and `calendar_interval` of `1d`, `1w` or `1M`. It has no calendar minute or hour, so don't substitute a fixed width for `calendar_interval: 1m` or `1h` and expect the same bucket keys.

Daylight saving changes follow Elasticsearch:

- When clocks go back, fixed-width buckets are keyed by local time, so the repeated hour gets its own buckets only when a bucket boundary falls inside it, as with `1h` or `30m`. A wider bucket that spans the change is longer: a `12h` bucket can last 13 hours, and in Europe/Rome both 02:30s fall in the single `3h` bucket that starts at local midnight and lasts 4 hours.
- When clocks go forward, a bucket whose local start is skipped starts at the transition instant, and the bucket that spans the change is shorter.
- When local midnight is skipped, the day starts at the transition instant.

## Time zones

The rounding functions take a branded `IanaTimeZone`. Use `ianaTimeZoneOrUtc` for untrusted input such as `dateFormat:tz`: it maps Kibana's `Browser` value to the browser's zone, and empty or unknown ids to UTC. `ianaTimeZone` throws instead.

Both also accept the fixed UTC offsets that Elasticsearch takes as a `time_zone`, such as `+05:30`, `-0800` or `Z`, for example from a rollup job. A fixed offset never changes, so it has no daylight saving transitions.

`bucketEnd` returns the exclusive upper bound of the bucket containing a timestamp. Use it, rather than adding the interval to the bucket key, when a filter or range has to stop where Elasticsearch ends the bucket.

## Picking an interval

`pickDateRounding(maxBuckets, { from, to, timeZone })` picks the finest interval that gives at most `maxBuckets` buckets over `[from, to)`, like `DateRoundingPicker` behind ES|QL `BUCKET(field, maxBuckets, from, to)` and `TBUCKET(maxBuckets)`. The same range and target give the same interval in DSL and ES|QL. `fitsInBuckets` checks a given interval, such as a manual one, against the same count.

## References

The rounding and picking rules mirror these Elasticsearch sources. Check them when Elasticsearch changes how it buckets dates:

- `Rounding.java`: [`TimeUnitRounding`](https://github.com/elastic/elasticsearch/blob/b9e5931bc2f42f3290c2a4f1701b1c120b2f6fed/server/src/main/java/org/elasticsearch/common/Rounding.java#L731) is the calendar rounding, [`TimeIntervalRounding`](https://github.com/elastic/elasticsearch/blob/b9e5931bc2f42f3290c2a4f1701b1c120b2f6fed/server/src/main/java/org/elasticsearch/common/Rounding.java#L1269) the fixed-width one, and [`getInterval()`](https://github.com/elastic/elasticsearch/blob/b9e5931bc2f42f3290c2a4f1701b1c120b2f6fed/server/src/main/java/org/elasticsearch/common/Rounding.java#L1815) builds the interval reported in the column metadata.
- `Bucket.java`: [`getIntervalMetadata`](https://github.com/elastic/elasticsearch/blob/b9e5931bc2f42f3290c2a4f1701b1c120b2f6fed/x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/expression/function/grouping/Bucket.java#L1172) writes the `bucket` metadata of an ES|QL `BUCKET` column, and [`DateRoundingPicker`](https://github.com/elastic/elasticsearch/blob/b9e5931bc2f42f3290c2a4f1701b1c120b2f6fed/x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/expression/function/grouping/Bucket.java#L139) picks the interval for a target number of buckets.
- `DateTrunc.java`: [`createRounding`](https://github.com/elastic/elasticsearch/blob/b9e5931bc2f42f3290c2a4f1701b1c120b2f6fed/x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/expression/function/scalar/date/DateTrunc.java#L284) turns a `BUCKET` interval literal into a rounding, for example `7 days` into a calendar week.

User docs: ES|QL [`BUCKET`](https://www.elastic.co/docs/reference/query-languages/esql/functions-operators/grouping-functions/bucket) and [`TBUCKET`](https://www.elastic.co/docs/reference/query-languages/esql/functions-operators/grouping-functions/tbucket), and the [`date_histogram` aggregation](https://www.elastic.co/docs/reference/aggregations/search-aggregations-bucket-datehistogram-aggregation).

## Tests

Unit tests live next to the source. Two Scout API specs compare the package with real Elasticsearch across DST changes, so run them after changing the rounding or picking rules:

- `src/platform/plugins/shared/data/test/scout/api/tests/date_rounding_bucket_keys.spec.ts` compares the bucket keys with ES|QL `BUCKET`, reading the rounding from the column metadata.
- `src/platform/plugins/shared/data/test/scout/api/tests/date_rounding_parity.spec.ts` compares the keys and counts with `date_histogram`, and the picked interval with ES|QL `BUCKET`.
