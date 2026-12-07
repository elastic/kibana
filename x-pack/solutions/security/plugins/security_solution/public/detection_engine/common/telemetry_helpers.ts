/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { api_detection_engine_model_rule_schema_ThreatArray as ThreatArray } from '@kbn/security-solution-detection-common';

export const extractThreatTechniqueIds = (threat?: ThreatArray): string[] => {
  if (!threat) {
    return [];
  }
  return threat.flatMap((entry) => entry.technique?.map((technique) => technique.id) ?? []);
};
