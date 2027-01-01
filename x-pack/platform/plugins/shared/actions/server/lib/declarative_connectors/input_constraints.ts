/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RE2JS } from 're2js';
import type { z } from '@kbn/zod/v4';
import type { DeclarativeJsonSchema, DeclarativeRequiredGroup } from './types';

export const MAX_PATTERN_LENGTH = 512;

/**
 * Patterns run on RE2, whose time is linear in the input, because they come from a catalog and are
 * matched against user input. RE2 has no lookaround or backreferences.
 */
const compilePattern = (pattern: string): RE2JS => RE2JS.compile(pattern);

/** Why a pattern cannot be used, or undefined when it can. */
export const getPatternError = (pattern: string): string | undefined => {
  try {
    compilePattern(pattern);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

/**
 * Adds a `pattern`, which matches anywhere in the value unless it is anchored, as in JSON Schema.
 * The pattern stays in the metadata, so the JSON Schema agents and Workflows see has it too.
 */
export const withPattern = (schema: z.ZodType, pattern: string): z.ZodType => {
  const compiled = compilePattern(pattern);
  return schema
    .refine((value) => typeof value === 'string' && compiled.matcher(value).find(), {
      message: `Must match the pattern ${pattern}`,
    })
    .meta({ pattern });
};

const isGroupSet = ({ required }: DeclarativeRequiredGroup, value: Record<string, unknown>) =>
  required.every((name) => value[name] !== undefined);

const describeGroups = (groups: DeclarativeRequiredGroup[]): string =>
  groups.map(({ required }) => required.join(' and ')).join('; or ');

type RequiredGroups = Pick<DeclarativeJsonSchema, 'oneOf' | 'anyOf'>;

const oneOfMessage = (groups: DeclarativeRequiredGroup[]) =>
  `Provide exactly one of: ${describeGroups(groups)}`;
const anyOfMessage = (groups: DeclarativeRequiredGroup[]) =>
  `Provide at least one of: ${describeGroups(groups)}`;

/**
 * The description of a schema with its `oneOf` and `anyOf` in words. The JSON Schema agents and
 * Workflows see has them only there: LLM APIs refuse a tool with either keyword at the top level
 * of its input.
 */
export const describeWithRequiredGroups = ({
  description,
  oneOf,
  anyOf,
}: RequiredGroups & Pick<DeclarativeJsonSchema, 'description'>): string | undefined => {
  const sentences = [
    ...(description ? [description] : []),
    ...(oneOf ? [`${oneOfMessage(oneOf)}.`] : []),
    ...(anyOf ? [`${anyOfMessage(anyOf)}.`] : []),
  ];
  return sentences.length > 0 ? sentences.join(' ') : description;
};

/** Adds the `oneOf` and `anyOf` of an object schema: which properties must be given together. */
export const withRequiredGroups = (
  schema: z.ZodType,
  { oneOf, anyOf }: RequiredGroups
): z.ZodType => {
  let result = schema;
  if (oneOf) {
    result = result.refine(
      (value) =>
        oneOf.filter((group) => isGroupSet(group, value as Record<string, unknown>)).length === 1,
      { message: oneOfMessage(oneOf) }
    );
  }
  if (anyOf) {
    result = result.refine(
      (value) => anyOf.some((group) => isGroupSet(group, value as Record<string, unknown>)),
      { message: anyOfMessage(anyOf) }
    );
  }
  return result;
};

/** Problems with the `oneOf` or `anyOf` of an object schema. */
export const getRequiredGroupErrors = (
  groups: DeclarativeRequiredGroup[],
  properties: Record<string, DeclarativeJsonSchema>
): string[] =>
  [...new Set(groups.flatMap(({ required }) => required))].flatMap((name) => {
    if (!Object.prototype.hasOwnProperty.call(properties, name)) {
      return [`"${name}" has no property definition.`];
    }
    return properties[name].default !== undefined
      ? [`"${name}" has a default, so it is always set.`]
      : [];
  });
