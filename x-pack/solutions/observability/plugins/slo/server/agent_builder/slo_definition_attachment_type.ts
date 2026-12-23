/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { createSLOParamsSchema, sloIdSchema } from '@kbn/slo-schema';
import { lazySchema, z } from '@kbn/zod';
import { SLO_DEFINITION_ATTACHMENT_TYPE } from '../../common/agent_builder/slo_definition_attachment';

const MAX_REPORTED_ISSUES = 5;

const sloDefinitionAttachmentDataSchema = lazySchema(() =>
  z.object({
    definition: createSLOParamsSchema.shape.body,
    sloId: sloIdSchema.optional(),
  })
);

const formatIssues = (issues: z.core.$ZodIssue[]): string =>
  issues
    .slice(0, MAX_REPORTED_ISSUES)
    .map(({ path, message }) => (path.length > 0 ? `${path.join('.')}: ${message}` : message))
    .join('\n');

/** Creates the attachment type holding an SLO definition that the user saves from its card. */
export const createSloDefinitionAttachmentType = (): AttachmentTypeDefinition => ({
  id: SLO_DEFINITION_ATTACHMENT_TYPE,

  validate: (input) => {
    const result = sloDefinitionAttachmentDataSchema.safeParse(input);
    if (!result.success) {
      return { valid: false, error: formatIssues(result.error.issues) };
    }
    return { valid: true, data: z.encode(sloDefinitionAttachmentDataSchema, result.data) };
  },

  format: () => ({}),

  getAgentDescription: () =>
    'An SLO definition attachment holds the full definition of an SLO: either a proposed SLO that is not saved yet, or a proposed change to an existing SLO identified by "sloId". Nothing is saved until the user selects Create SLO or Update SLO on its card.',
});
