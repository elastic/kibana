/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { yieldToEventLoop } from '@kbn/workflows/server';
import {
  createRegex,
  MAX_MATCH_COUNT,
  validateInputLength,
  validateSourceInput,
} from './regex_utils';
import { dataRegexExtractStepCommonDefinition } from '../../../common/steps/data';
import { createServerStepDefinition } from '../../step_registry/types';

function extractFieldsFromMatch(
  match: RegExpMatchArray,
  fields: Record<string, string>
): Record<string, unknown> {
  const extractedFields: Record<string, unknown> = {};

  for (const [fieldName, groupRef] of Object.entries(fields)) {
    if (groupRef.startsWith('$')) {
      const index = parseInt(groupRef.slice(1), 10);
      extractedFields[fieldName] = isNaN(index) ? null : (match[index] ?? null);
    } else {
      extractedFields[fieldName] = match.groups?.[groupRef] ?? null;
    }
  }

  return extractedFields;
}

type ExtractedItem = Record<string, unknown> | Array<Record<string, unknown>> | null;

function extractFromString(
  item: string,
  matchRegex: RegExp,
  fields: Record<string, string>,
  all: boolean,
  maxMatches: number
): { item: ExtractedItem; matchCount: number; matched: boolean } {
  if (all) {
    const extracted: Array<Record<string, unknown>> = [];
    for (const match of item.matchAll(matchRegex)) {
      if (extracted.length >= maxMatches) {
        throw new Error(`Pattern matched more than ${MAX_MATCH_COUNT} times`);
      }
      extracted.push(extractFieldsFromMatch(match, fields));
    }
    return { item: extracted, matchCount: extracted.length, matched: extracted.length > 0 };
  }

  const match = item.match(matchRegex);
  if (!match) {
    return { item: null, matchCount: 0, matched: false };
  }
  return { item: extractFieldsFromMatch(match, fields), matchCount: 1, matched: true };
}

function noMatchError(pattern: string, all: boolean): Error {
  const fallback = all ? 'an empty list' : 'null';
  return new Error(
    `Pattern "${pattern}" did not match the source text. Set errorIfNoMatch to false to return ${fallback} instead.`
  );
}

export const dataRegexExtractStepDefinition = createServerStepDefinition({
  ...dataRegexExtractStepCommonDefinition,
  handler: async (context) => {
    try {
      const source = context.config.source;
      const errorIfNoMatch = context.config.errorIfNoMatch || false;
      const { pattern, fields, flags = '', all = false } = context.input;

      const sourceValidation = validateSourceInput(source, context.logger);
      if (!sourceValidation.valid) {
        return { error: sourceValidation.error };
      }
      const { isArray } = sourceValidation;

      const sourceArray = isArray
        ? (source as unknown[])
        : [source as string | Record<string, unknown>];
      const shouldReturnObject = !isArray;

      if (sourceArray.length === 0) {
        context.logger.debug('Input array is empty, returning empty array');
        return { output: [] };
      }

      context.logger.debug(
        `Extracting from ${sourceArray.length} item(s) using pattern: ${pattern} with flags: ${flags}`
      );

      // Validate the regex pattern with the user-provided flags
      const regexResult = createRegex(pattern, flags, {
        error: (message: string, error?: unknown) =>
          context.logger.error(message, error as Error | undefined),
        warn: (message: string) => context.logger.warn(message),
      });
      if ('error' in regexResult) {
        return { error: regexResult.error };
      }

      // The global flag makes String.match return full matches and drop capture groups.
      // all: true uses matchAll, which needs that flag. Otherwise the flag is removed.
      const matchFlags = all
        ? flags.includes('g')
          ? flags
          : `${flags}g`
        : flags.replace(/g/g, '');
      const matchRegex = new RegExp(pattern, matchFlags);

      const extractedItems: ExtractedItem[] = [];
      let matchCount = 0;

      for (const item of sourceArray) {
        await yieldToEventLoop();
        // Check for cancellation to allow prompt workflow termination
        if (context.abortSignal.aborted) {
          context.logger.debug('Regex extraction cancelled via abort signal');
          return {
            error: new Error('Operation cancelled'),
          };
        }

        if (typeof item !== 'string') {
          context.logger.warn(`Skipping non-string item in array: ${typeof item}`);
          extractedItems.push(null);
        } else {
          const lengthValidation = validateInputLength(item, context.logger);
          if (!lengthValidation.valid) {
            return { error: lengthValidation.error };
          }
          const extracted = extractFromString(
            item,
            matchRegex,
            fields,
            all,
            MAX_MATCH_COUNT - matchCount
          );
          if (!extracted.matched && errorIfNoMatch) {
            context.logger.error(`No match found for pattern: ${pattern}`);
            return { error: noMatchError(pattern, all) };
          }
          matchCount += extracted.matchCount;
          extractedItems.push(extracted.item);
        }
      }

      context.logger.debug(
        `Extraction complete: ${matchCount} matches found out of ${sourceArray.length} item(s)`
      );

      return { output: shouldReturnObject ? extractedItems[0] : extractedItems };
    } catch (error) {
      context.logger.error('Failed to extract data', error);
      return {
        error: new Error(
          error instanceof Error ? error.message : 'Failed to extract data using regex'
        ),
      };
    }
  },
});
