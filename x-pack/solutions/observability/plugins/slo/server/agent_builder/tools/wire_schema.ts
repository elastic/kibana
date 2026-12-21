/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSLOParamsSchema, updateSLOParamsSchema } from '@kbn/slo-schema';
import { lazySchema, z } from '@kbn/zod/v4';

type WireSchema<T extends z.ZodType> =
  T extends z.ZodOptional<infer Inner>
    ? z.ZodOptional<z.ZodType<z.input<Inner>>>
    : z.ZodType<z.input<T>>;

const toWireSchema = <T extends z.ZodType>(schema: T): WireSchema<T> => {
  const wire = z.fromJSONSchema(z.toJSONSchema(schema, { io: 'input' }));
  return (schema instanceof z.ZodOptional ? wire.optional() : wire) as WireSchema<T>;
};

/*
 * Agent Builder parses the params of an agent tool call twice (LangChain, then the tool runner),
 * and the duration codecs cannot parse the Duration they decode to. The tool schemas keep the
 * wire (string) form of the fields holding durations, and the handlers decode the params with
 * the SLO schemas.
 */

export const sloCreateWireSchema = lazySchema(() => {
  const { body } = createSLOParamsSchema.shape;
  return body.extend({
    timeWindow: toWireSchema(body.shape.timeWindow),
    objective: toWireSchema(body.shape.objective),
    settings: toWireSchema(body.shape.settings),
  });
});

export const sloUpdateWireSchema = lazySchema(() => {
  const { body } = updateSLOParamsSchema.shape;
  return body.extend({
    timeWindow: toWireSchema(body.shape.timeWindow),
    objective: toWireSchema(body.shape.objective),
    settings: toWireSchema(body.shape.settings),
  });
});
