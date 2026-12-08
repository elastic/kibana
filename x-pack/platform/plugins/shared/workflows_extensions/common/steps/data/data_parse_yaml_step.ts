/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { StepCategory } from '@kbn/workflows';
import { lazySchema, z } from '@kbn/zod/v4';
import type { CommonStepDefinition } from '../../step_registry/types';

export const DataParseYamlStepTypeId = 'data.parseYaml' as const;

export const ConfigSchema = lazySchema(() =>
  z.object({
    source: z.unknown(),
  })
);

export const InputSchema = lazySchema(() => z.object({}));

export const OutputSchema = lazySchema(() => z.unknown());

export type DataParseYamlStepConfigSchema = typeof ConfigSchema;
export type DataParseYamlStepInputSchema = typeof InputSchema;
export type DataParseYamlStepOutputSchema = typeof OutputSchema;

export const dataParseYamlStepCommonDefinition: CommonStepDefinition<
  DataParseYamlStepInputSchema,
  DataParseYamlStepOutputSchema,
  DataParseYamlStepConfigSchema
> = {
  id: DataParseYamlStepTypeId,
  category: StepCategory.Data,
  label: i18n.translate('workflowsExtensions.dataParseYamlStep.label', {
    defaultMessage: 'Parse YAML',
  }),
  description: i18n.translate('workflowsExtensions.dataParseYamlStep.description', {
    defaultMessage: 'Parse a YAML string into a structured object or array',
  }),
  documentation: {
    details: `# Parse YAML

Parse a YAML string into a structured object or array for use in downstream steps.

## Basic Usage

\`\`\`yaml
- name: parse-response
  type: data.parseYaml
  source: "\${{ steps.http_request.output.body }}"
\`\`\`

## Behavior

- If the source is already a structured type (object, array, number, boolean), it is returned as-is.
- If the source is a valid YAML string, it is parsed and returned.
- If the source is an invalid YAML string, the step returns an error with the parse location.

## Configuration

- **source** (required): The YAML string to parse. Can be a template expression.

## Output

Returns the parsed value — an object, array, string, number, boolean, or null.

## Size Limits

Inputs larger than 10 MB are rejected to prevent excessive memory usage.
`,
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
