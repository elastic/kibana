/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v5 as uuidv5 } from 'uuid';

const ID_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

const SCAFFOLD_TAG = 'alerting-scaffold';

/** Tag rules so cleanup can find everything a scenario created. */
export const scenarioTag = (scenarioName: string): string =>
  `${SCAFFOLD_TAG}:scenario:${scenarioName}`;

export const scaffoldTags = (scenarioName: string): readonly [string, string] => [
  SCAFFOLD_TAG,
  scenarioTag(scenarioName),
];

/** Stable id for one rule a scenario owns. Copying the rule into another scenario does not collide. */
export const ruleId = (scenarioName: string, key: string): string =>
  uuidv5(`${scenarioName}:${key}:rule`, ID_NAMESPACE);
