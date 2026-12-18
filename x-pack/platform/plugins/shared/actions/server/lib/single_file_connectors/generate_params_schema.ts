/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { z as z4 } from '@kbn/zod/v4';

import type { ActionTypeParams, ValidatorType } from '../../types';

const fetchOptionsSchema = z4
  .object({
    max_content_length: z4.number().positive().optional(),
  })
  .strict()
  .optional();

export const generateParamsSchema = (
  actions: ConnectorSpec['actions'],
  options: { dynamicActions?: boolean } = {}
): ValidatorType<ActionTypeParams> => {
  const actionKeys = Object.keys(actions);

  if (!actionKeys.length) throw new Error('No actions defined');

  const actionParamSchemas = actionKeys.map((key) =>
    z4
      .object({
        subAction: z4.literal(key),
        subActionParams: actions[key].input,
        fetchOptions: fetchOptionsSchema,
      })
      .strict()
  );

  const staticSchema = z4.discriminatedUnion('subAction', [
    // to make zod types happy
    actionParamSchemas[0],
    ...actionParamSchemas.slice(1),
  ]);

  if (!options.dynamicActions) {
    return { schema: staticSchema };
  }

  // Discovered action names are not known here: accept any other name with free-form params. The
  // handler and the server it calls validate the params. Spec actions are excluded, so their
  // params cannot skip the strict schema above.
  const dynamicSchema = z4
    .object({
      subAction: z4
        .string()
        .min(1)
        .max(256)
        .refine((name) => !actionKeys.includes(name)),
      subActionParams: z4.record(z4.string().max(256), z4.unknown()),
      fetchOptions: fetchOptionsSchema,
    })
    .strict();

  return { schema: z4.union([staticSchema, dynamicSchema]) };
};
