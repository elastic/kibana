/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CreateSLOInput } from '@kbn/slo-schema';
import {
  SLO_DEFINITION_ATTACHMENT_TYPE,
  type SloDefinitionAttachment,
} from '../../common/agent_builder/slo_definition_attachment';
import type { SloDefinitionSaver } from './save_slo_definition';

export const sloDefinition: CreateSLOInput = {
  name: 'Checkout availability',
  description: 'Successful checkout requests over 30 days',
  indicator: {
    type: 'sli.kql.custom',
    params: {
      index: 'logs-checkout-*',
      good: 'http.response.status_code < 500',
      total: 'http.response.status_code: *',
      timestampField: '@timestamp',
    },
  },
  timeWindow: { duration: '30d', type: 'rolling' },
  budgetingMethod: 'occurrences',
  objective: { target: 0.995 },
  tags: ['checkout'],
};

export const buildSloDefinitionAttachment = (
  overrides: Partial<SloDefinitionAttachment> = {}
): SloDefinitionAttachment => ({
  id: 'attachment-1',
  type: SLO_DEFINITION_ATTACHMENT_TYPE,
  data: { definition: sloDefinition },
  versionData: { version: 1, versionCount: 1, createdAt: '2026-12-23T10:00:00.000Z' },
  ...overrides,
});

export const buildSloDefinitionSaver = (
  overrides: Partial<SloDefinitionSaver> = {}
): SloDefinitionSaver => ({
  getTargetSloId: () => undefined,
  isSaved: () => false,
  save: async () => {},
  subscribe: () => () => {},
  ...overrides,
});
