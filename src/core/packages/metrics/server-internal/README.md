# @kbn/core-metrics-server-internal

To see what a Kibana instance was doing when a request slowed down, check `collected_at`. Subscribing to `core.metrics.getOpsMetrics$()` replays the latest sample; it doesn't trigger a new measurement.

[MetricsService](src/metrics_service.ts) takes the first sample during setup, then repeats at [`ops.interval`](src/ops_config.ts) (default five seconds). The [ops collector](src/ops_metrics_collector.ts) combines [process, host, HTTP and Elasticsearch client measurements](/src/core/packages/metrics/collectors-server/README.md). The service resets interval counters and publishes the snapshot used by the [status route](/src/core/packages/status/server/src/routes/status.ts) and [Core usage data](/src/core/packages/usage-data/server-internal/README.md).

## Event loop utilization

The [HTTP rate limiter](/src/core/packages/http/rate-limiter-server-internal/src/service.ts) needs a trend, not just the latest interval. Starting in preboot, a separate sampler feeds `getEluMetrics$()` with averages over 15, 30 and 60 seconds. Each starts at zero and [switches to exponential smoothing](src/exponential_moving_average.ts) once its window fills. Setup doesn't reset these averages.

To investigate an individual long block, follow the [event loop watchdog](src/event_loop_watchdog/event_loop_watchdog_service.ts). Its detection and profiling thresholds are independent of the sampling interval.

## Entry points

- `@kbn/core-metrics-server-internal`: Core implementation.
- `@kbn/core-metrics-server-internal/mocks`: [`metricsServiceMock` and `sampleEsClientMetrics`](mocks.ts).
