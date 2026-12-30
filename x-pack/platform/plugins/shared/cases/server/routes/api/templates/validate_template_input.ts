/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse as yamlParse } from 'yaml';
import type { ParsedTemplateDefinition } from '../../../../common/types/domain/template/v1';
import { ParsedTemplateDefinitionSchema } from '../../../../common/types/domain/template/v1';
import { StrictFieldsArraySchema } from '../../../../common/types/domain/template/strict_fields';

interface DefinitionValidationSuccess {
  valid: true;
}

interface DefinitionValidationFailure {
  valid: false;
  message: string;
}

export type DefinitionValidationResult = DefinitionValidationSuccess | DefinitionValidationFailure;

type StructuralParseResult =
  | { valid: true; data: ParsedTemplateDefinition }
  | DefinitionValidationFailure;

export interface DefinitionValidationOptions {
  /**
   * Reject keys the schema does not recognise instead of silently dropping them. Enabled by the
   * public write routes so typos such as `severty` surface as errors; internal routes stay lenient
   * because stored definitions may still carry legacy keys.
   */
  rejectUnknownKeys?: boolean;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Walks the raw YAML next to the schema-parsed result (zod strips unknown keys) and returns the
 * dotted path of every raw key that did not survive parsing.
 */
const collectUnknownKeys = (raw: unknown, parsed: unknown, path: string[] = []): string[] => {
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    return raw.flatMap((item, index) =>
      collectUnknownKeys(item, parsed[index], [...path, `${index}`])
    );
  }
  if (isPlainObject(raw) && isPlainObject(parsed)) {
    return Object.keys(raw).flatMap((key) =>
      key in parsed
        ? collectUnknownKeys(raw[key], parsed[key], [...path, key])
        : [[...path, key].join('.')]
    );
  }
  return [];
};

/** Shared parse step: parseable YAML, then schema-valid against `ParsedTemplateDefinitionSchema`. */
const parseAndValidateStructure = (
  definition: string,
  { rejectUnknownKeys = false }: DefinitionValidationOptions = {}
): StructuralParseResult => {
  let parsedYaml: unknown;
  try {
    parsedYaml = yamlParse(definition);
  } catch (yamlError) {
    return { valid: false, message: `Invalid YAML definition: ${yamlError}` };
  }

  const definitionResult = ParsedTemplateDefinitionSchema.safeParse(parsedYaml);
  if (!definitionResult.success) {
    return {
      valid: false,
      message: `Invalid template definition: ${JSON.stringify(definitionResult.error.issues)}`,
    };
  }

  if (rejectUnknownKeys) {
    const unknownKeys = collectUnknownKeys(parsedYaml, definitionResult.data);
    if (unknownKeys.length > 0) {
      return {
        valid: false,
        message: `Invalid template definition: unrecognized key(s): ${unknownKeys.join(', ')}`,
      };
    }
  }

  return { valid: true, data: definitionResult.data };
};

/**
 * Validates a template write body's YAML `definition`: parseable YAML, then schema-valid against
 * `ParsedTemplateDefinitionSchema`. Does NOT check the authoring charset — use this for UPDATE
 * routes, where only `TemplatesService` (via `assertFieldNamesAreAuthorable`) has the existing
 * template needed to grandfather field names that predate the authoring-charset rule; re-running
 * an ungrandfathered strict check here would permanently lock a legacy-named template out of
 * every future edit, including ones that never touch the offending field.
 */
export const validateTemplateStructure = (
  definition: string,
  options?: DefinitionValidationOptions
): DefinitionValidationResult => {
  const result = parseAndValidateStructure(definition, options);
  return result.valid ? { valid: true } : result;
};

/**
 * Validates a template write body's YAML `definition`: structure (see `validateTemplateStructure`)
 * plus the authoring-charset check on every field name. Single source of truth shared by the
 * internal and public template CREATE routes (and the public create `dry_run` preflight) so their
 * acceptance criteria cannot drift. UPDATE routes use `validateTemplateStructure` instead — see
 * its doc for why the strict check can't be grandfather-aware at this layer.
 */
export const validateTemplateDefinition = (
  definition: string,
  options?: DefinitionValidationOptions
): DefinitionValidationResult => {
  const structuralResult = parseAndValidateStructure(definition, options);
  if (!structuralResult.valid) {
    return structuralResult;
  }

  // Check field names against the authoring charset (strict subset of the lenient read schema).
  // Runs separately from the structural check above so the error message names the offending
  // field rather than surfacing as a generic schema failure.
  const strictFieldsResult = StrictFieldsArraySchema.safeParse(structuralResult.data.fields);
  if (!strictFieldsResult.success) {
    const firstIssue = strictFieldsResult.error.issues[0];
    return {
      valid: false,
      message: firstIssue?.message ?? 'One or more field names are invalid.',
    };
  }

  return { valid: true };
};
