/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stringify as yamlStringify } from 'yaml';
import { z, lazySchema } from '@kbn/zod/v4';
import { TemplateSchema } from '../../../../common/types/domain/template/v1';

/**
 * The public template write body (POST / PUT /api/cases/templates). Deliberately a strict,
 * caller-ownable subset of the internal `CreateTemplateInputSchema`/`UpdateTemplateInputSchema`:
 * server-managed attributes (`author`, `usageCount`, `fieldCount`, `fieldDefinitions`,
 * `lastUsedAt`, `isLatest`, `isDefault`, `legacyKey`) are not accepted — the internal service
 * computes or ignores them, but a public contract must not appear to accept inputs it discards.
 * Unknown keys are rejected so the accepted surface can grow without ambiguity.
 */
const PublicTemplateWriteInputSchema = lazySchema(() =>
  z.strictObject({
    /**
     * Template identity name (unique per owner, case-insensitive). Optional when the YAML
     * definition provides a case-default title (`name:`), which is then used as the identity name.
     */
    name: TemplateSchema.shape.name.optional(),
    owner: TemplateSchema.shape.owner,
    /**
     * The template definition: a YAML string, or an object (the `definition` GET returns). Provide
     * exactly one of `definition` or `definitionString`.
     */
    definition: z
      .union([TemplateSchema.shape.definition, z.record(z.string(), z.unknown())])
      .optional(),
    /** The template definition as a YAML string (the `definitionString` GET returns). */
    definitionString: TemplateSchema.shape.definition.optional(),
    description: TemplateSchema.shape.description,
    tags: TemplateSchema.shape.tags,
    /** Disabled templates are hidden from the case creation flow. Defaults to enabled. */
    isEnabled: TemplateSchema.shape.isEnabled,
  })
);

/**
 * Validates the body and normalizes the definition to a single YAML string in `definition`, so
 * callers can send back either field GET returns. `definitionString` is consumed here.
 */
export const PublicTemplateWriteBodySchema = lazySchema(() =>
  PublicTemplateWriteInputSchema.superRefine(({ definition, definitionString }, ctx) => {
    if (definition === undefined && definitionString === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'One of `definition` or `definitionString` is required.',
        path: ['definition'],
      });
    }
    if (definition !== undefined && definitionString !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide either `definition` or `definitionString`, not both.',
        path: ['definitionString'],
      });
    }
  }).transform(({ definition, definitionString, ...rest }) => {
    const rawDefinition = definitionString ?? definition;
    return {
      ...rest,
      definition: typeof rawDefinition === 'string' ? rawDefinition : yamlStringify(rawDefinition),
    };
  })
);

export type PublicTemplateWriteBody = z.infer<typeof PublicTemplateWriteBodySchema>;
