/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseWorkflowYamlToJSON } from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import { connectorParamsSchemaResolver } from './connector_params_schema_resolver';

/** Parses workflow YAML against the full workflow schema, the same way in the editor and on the server. */
export const parseWorkflowYaml = (
  yaml: string,
  zodSchema: z.ZodType
): ReturnType<typeof parseWorkflowYamlToJSON> =>
  parseWorkflowYamlToJSON(yaml, zodSchema, { connectorParamsSchemaResolver });
