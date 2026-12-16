# @kbn/alerting-scaffold

Creates and removes named sets of alerting rules on a running Kibana. A **scenario** is the rules for one dataset.

This package writes rules only. Set them up first, then load the dataset, so the rules are already in place when the data arrives.

## Usage

Kibana must be running.

```bash
node scripts/alerting_scaffold.js setup orca_bench
node scripts/alerting_scaffold.js cleanup orca_bench
```

`setup` creates every rule in the scenario. Running it again replaces those same rules. `cleanup` deletes every rule tagged for that scenario, including rules you have since removed from the scenario file. `setup` only writes the rules currently in the file, so run `cleanup` and then `setup` to drop a rule.

| Flag | Default | Description |
| --- | --- | --- |
| `--kibana-url` | `http://localhost:5601` | Kibana base URL. In dev mode the command follows the redirect to the three-character base path. If a request is still redirected, pass the URL with that path included. |
| `--auth` | `elastic:changeme` | Basic auth as `user:password`. |
| `--space` | `default` | Kibana space id. |

An unknown scenario name prints the scenarios currently registered.

## Scenarios

| Name | Dataset |
| --- | --- |
| `orca_bench` | ES\|QL rules for an ORCA-bench replay of the OpenTelemetry demo. Each rule is tagged with the incidents it is expected to open. |

## How a scenario is applied

Each rule gets a stable id from the scenario name and the rule `key`. The same key in another scenario is a different rule. `setup` sends `PUT /api/alerting/v2/rules/{id}`, so a second run updates the rule in place.

Every rule is tagged `alerting-scaffold` and `alerting-scaffold:scenario:<name>`. Tags you set on `metadata.tags` are kept beside those. `cleanup` lists rules with the scenario tag and deletes them.

Rules in one scenario are written together. If a request fails, the command reports every failure from that run.

Scenario names and rule keys use lowercase letters, numbers, and underscores. Keys are unique within a scenario, and `Scenario.name` matches the name you pass on the command line and the key in the registry.

## Add a scenario

Add `scenarios/<name>.ts` that exports a `Scenario`, then register it in [`scenarios/index.ts`](scenarios/index.ts) under that same name.

```ts
import type { RuleDefinition, Scenario } from '../lib/types';

const errorSpike: RuleDefinition = {
  key: 'error_spike',
  rule: {
    kind: 'alert',
    metadata: { name: 'Error spike', tags: ['checkout_outage'] },
    schedule: { every: '1m', lookback: '5m' },
    query: {
      base: 'FROM logs-* | WHERE log.level == "error" | STATS error_count = COUNT(*) BY service.name',
      breach: { segment: 'WHERE error_count > 30' },
    },
    grouping: { fields: ['service.name'] },
    recovery: { strategy: 'no_breach' },
    no_data: { strategy: 'ignore' },
    time_field: '@timestamp',
  },
};

export const checkoutReplay: Scenario = {
  name: 'checkout_replay',
  rules: [errorSpike],
};
```

```ts
import type { Scenario } from '../lib/types';
import { checkoutReplay } from './checkout_replay';
import { orcaBench } from './orca_bench';

export const scenarios: Record<string, Scenario> = {
  checkout_replay: checkoutReplay,
  orca_bench: orcaBench,
};
```

```bash
node scripts/alerting_scaffold.js setup checkout_replay
```
