/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CreateSLOInput } from '@kbn/slo-schema';

export const SLO_DEFINITION_ATTACHMENT_TYPE = 'observability.slo_definition';

export interface SloDefinitionAttachmentData {
  definition: CreateSLOInput;
  sloId?: string;
}
