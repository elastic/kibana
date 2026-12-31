# @kbn/core-metrics-collectors-server

The [metrics service](/src/core/packages/metrics/server-internal/README.md) decides **when** to sample. Each collector determines **what period** a value describes.

For example, the [HTTP collector](src/server.ts) counts requests as they arrive and records status codes and durations when responses finish. A request can span two samples, so `requests.total` and the sum of the status code counts need not match. Reset clears those counts and timings. Concurrent connections, like [Elasticsearch client sockets](src/elasticsearch_client.ts), are a snapshot.

The [process collector](src/process.ts) reports event loop [delay](src/event_loop_delays_monitor.ts) in milliseconds and [utilization](src/event_loop_utilization_monitor.ts) as the fraction of time the loop was active since reset. `event_loop_delay` is the histogram maximum, not its mean.

The [OS collector](src/os.ts) measures host memory separately from the Node.js heap. Missing container statistics don't mean zero usage: the [cgroup collector](src/cgroup/cgroup.ts) returns no fields if it can't locate or read the cgroup files.

## Entry points

The package root has no public API.

- `@kbn/core-metrics-collectors-server/internal`: Core collectors and event loop monitors.
- `@kbn/core-metrics-collectors-server/mocks`: [collector and event loop delay mocks](mocks.ts) for unit tests that don't depend on real timing.
