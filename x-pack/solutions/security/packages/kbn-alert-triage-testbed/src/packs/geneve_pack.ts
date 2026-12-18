/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PackScenario } from '../pack';
import { CLOUD_PACK, scenariosOf } from './cloud_pack';
import { GENEVE_EVENTS } from './geneve_cloud_events';
import { routineScenariosOf } from './geneve_routine_templates';
import { contentKeysOf, GENEVE_PROFILE_CONTENT } from './geneve_profile_content';

const AUTHORED_RULES = new Set(CLOUD_PACK.map((scenario) => scenario.rule.ruleId));

const GENEVE_RULES = GENEVE_EVENTS.filter((event) => !AUTHORED_RULES.has(event.ruleId));

const profiled: PackScenario[] = GENEVE_RULES.flatMap((event) => {
  const content = GENEVE_PROFILE_CONTENT[event.ruleId];
  const replaced = content ? contentKeysOf(content) : new Set<string>();
  return scenariosOf({
    slug: `geneve-${event.ruleId}`,
    rule: {
      ruleId: event.ruleId,
      version: event.version,
      kind: event.kind,
      type: event.type,
    },
    builder: event.builder,
    fields: {},
    allProfileFields: Object.fromEntries(
      Object.entries(event.fields).filter(([key]) => !replaced.has(key))
    ),
    ...(content ? { profileFields: content.profiles } : {}),
    optional: true,
    fixedKeys: Object.keys(event.fields),
  });
});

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

const routine: PackScenario[] = GENEVE_RULES.flatMap(routineScenariosOf);

export const GENEVE_PACK: PackScenario[] = [...profiled, ...bare, ...routine];
