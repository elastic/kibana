/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLCustomIndicator, SLODefinition } from '../../domain/models';

export type EsqlSLODefinition = SLODefinition & { indicator: ESQLCustomIndicator };

export const isEsqlSLO = (slo: SLODefinition): slo is EsqlSLODefinition =>
  slo.indicator.type === 'sli.esql.custom';
