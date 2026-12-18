/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PackScenario } from '../pack';
import { CLOUD_PACK, scenariosOf } from './cloud_pack';
import { GENEVE_EVENTS } from './geneve_cloud_events';

const AUTHORED_RULES = new Set(CLOUD_PACK.map((scenario) => scenario.rule.ruleId));

const GENEVE_RULES = GENEVE_EVENTS.filter((event) => !AUTHORED_RULES.has(event.ruleId));

const profiled: PackScenario[] = GENEVE_RULES.flatMap((event) =>
  scenariosOf({
    slug: `geneve-${event.ruleId}`,
    rule: {
      ruleId: event.ruleId,
      version: event.version,
      kind: event.kind,
      type: event.type,
    },
    builder: event.builder,
    fields: {},
    allProfileFields: event.fields,
    optional: true,
    fixedKeys: Object.keys(event.fields),
  })
);

const bare: PackScenario[] = GENEVE_RULES.map((event) => ({
  id: `geneve-${event.ruleId}-bare`,
  rule: { ruleId: event.ruleId, version: event.version, kind: event.kind, type: event.type },
  builder: event.builder,
  truth: 'expected_middle',
  provenance: 'generated',
  variantKind: 'base',
  fields: {},
  changedIndicators: [],
  hour: 0,
  variants: [event.fields],
  optional: true,
  fixedKeys: Object.keys(event.fields),
}));

export const GENEVE_PACK: PackScenario[] = [...profiled, ...bare];
