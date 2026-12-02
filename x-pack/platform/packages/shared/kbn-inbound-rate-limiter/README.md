# @kbn/inbound-rate-limiter

In-memory limits for unauthenticated routes. Each Kibana process keeps its own counts. There is no cluster-wide limit.

## `InboundRateLimiter`

Sliding-window counters. The caller names the budgets, for example `remoteAddress` and `page`. Each budget keeps its own key map, with at most `maxKeys` keys.

```ts
const limiter = new InboundRateLimiter<'remoteAddress' | 'page'>({
  enabled: true,
  maxKeys: 10_000,
  budgets: {
    remoteAddress: { limit: 10, windowMs: 60_000 },
    page: { limit: 60, windowMs: 60_000 },
  },
});

limiter.peek('remoteAddress', ip); // denied when the key is over the budget; does not count
limiter.record('remoteAddress', ip); // counts a failed attempt
limiter.consume('page', pageKey); // counts an accepted request and returns the decision
```

A denied decision has `retryAfterSeconds`, from 1 second up to the window. A peek of an unknown key is always allowed.

Each budget keeps at most `maxKeys` keys. Keys whose windows ended are removed only when the map is full. While the map is full of live keys:

- `consume` denies a new key.
- `record` drops the attempt for a new key, and a later `peek` of that key stays allowed. So the `peek` and `record` pattern does not limit failed attempts for new keys until old windows end. Choose a `maxKeys` above the number of keys you expect in two windows.

`maxKeys`, `limit`, and `windowMs` must be finite numbers of at least 1. The constructor throws otherwise. A fraction rounds the cap up: a `limit` of 2.5 allows 3.

## `InboundAdmission`

Caps the requests in flight, for the process and per key. `tryAdmit(key)` returns `release`. Call it once when the request completes. A denied decision has `scope: 'process'` or `scope: 'key'`. Both caps must be finite numbers of at least 1.

```ts
const admission = new InboundAdmission({ enabled: true, maxInFlight: 50, maxInFlightPerKey: 10 });
const decision = admission.tryAdmit(pageKey);
if (decision.allowed) {
  request.events.completed$.subscribe({ next: decision.release });
}
```
