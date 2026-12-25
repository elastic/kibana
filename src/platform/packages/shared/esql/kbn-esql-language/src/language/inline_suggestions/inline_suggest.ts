/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLCallbacks } from '@kbn/esql-types';
import { EsqlQuery } from '@elastic/esql';
import type { ESQLSource } from '@elastic/esql/types';
import {
  getPatternQueryMode,
  getExplicitApproximation,
  type PatternQueryMode,
  getRecommendedQueriesTemplates,
  getTimeAndCategorizationFields,
} from '../../commands/registry/options/recommended_queries';
import { getColumnsByTypeRetriever } from '../shared/columns_retrieval_helpers';
import { getFromCommandHelper } from '../shared/resources_helpers';
import type { InlineSuggestionItem } from './types';
import { fromCache, setToCache } from './inline_suggestions_cache';

/**
 * Normalizes query text by removing comments and newlines
 */
function processQuery(query: string): string {
  return query
    .replace(/\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\//g, '') // Remove block comments (/* */)
    .replace(/\/\/.*$/gm, '') // Remove line comments (//)
    .replace(/[\n\r]/g, ' ') // Remove newlines
    .replace(/\s*\|\s*/g, ' | ') // Normalize pipe spacing
    .replace(/\s{2,}/g, ' ') // Collapse multiple spaces (e.g. from multiline pretty-printer indentation)
    .trim();
}

/**
 * Removes duplicate suggestions
 */
function removeDuplicates(suggestions: InlineSuggestionItem[]): InlineSuggestionItem[] {
  const seenKeys = new Set<string>();
  return suggestions.filter((item) => {
    const key = processQuery(item.insertText).toLowerCase();
    if (seenKeys.has(key)) {
      return false;
    }
    seenKeys.add(key);
    return true;
  });
}

/**
 * Filters suggestions by prefix and ensures they're different from the current text
 */
function filterByPrefix(
  suggestions: InlineSuggestionItem[],
  prefix: string,
  fullText: string
): InlineSuggestionItem[] {
  const normalizedFullText = processQuery(fullText).toLowerCase();

  return suggestions.filter((item) => {
    const normalizedText = processQuery(item.insertText).toLowerCase();
    return (
      normalizedText.startsWith(prefix) &&
      normalizedText !== prefix &&
      normalizedText !== normalizedFullText
    );
  });
}

/**
 * Trims the prefix from the insert text to show only the completion part
 */
function trimSuggestionPrefix(
  item: InlineSuggestionItem,
  prefixLength: number
): InlineSuggestionItem {
  return {
    ...item,
    insertText: processQuery(item.insertText).substring(prefixLength),
  };
}

/**
 * Fetches data sources and determines the FROM command
 */
async function getQuerySource(query: string, callbacks?: ESQLCallbacks) {
  const root = EsqlQuery.fromSrc(query).ast;
  const source = root.commands.find(({ name }) => name === 'from' || name === 'ts');
  const indices = (source?.args as ESQLSource[] | undefined)
    ?.filter((arg) => arg.sourceType === 'index')
    .map((index) => index.name)
    .join(',');
  const fromCommand = indices ? `FROM ${indices}` : await getFromCommandHelper(callbacks);
  // Match inline suggestions against the user's existing header, including its original formatting.
  const header =
    root.header?.length && source ? Array.from(query).slice(0, source.location.min).join('') : '';
  return {
    fromCommand,
    header,
    hasApproximation: Boolean(header && getExplicitApproximation(root)),
  };
}

/**
 * Fetches extension-based suggestions using the user's query text so
 * the centralized source-completeness check in getEditorExtensions can
 * correctly decide whether to fetch or return empty.
 */
async function getExtensionSuggestions(
  queryText: string,
  range: InlineSuggestionItem['range'],
  callbacks?: ESQLCallbacks
): Promise<InlineSuggestionItem[]> {
  const editorExtensions = await callbacks
    ?.getEditorExtensions?.(queryText)
    .then((result) => result ?? { recommendedQueries: [] });

  return (editorExtensions?.recommendedQueries || []).map((query) => ({
    insertText: query.query,
    range,
  }));
}

/**
 * Fetches history-based suggestions
 */
async function getHistorySuggestions(
  range: InlineSuggestionItem['range'],
  callbacks?: ESQLCallbacks
): Promise<InlineSuggestionItem[]> {
  const historyStarredItems = await callbacks
    ?.getHistoryStarredItems?.()
    .then((result) => result ?? []);

  return (historyStarredItems || []).map((item) => ({
    insertText: item,
    range,
  }));
}

/**
 * Gets template-based suggestions with caching
 */
function getCachedRecommendedTemplateSuggestions(
  fromCommand: string,
  timeField: string,
  categorizationField: string | undefined,
  range: InlineSuggestionItem['range'],
  patternMode: PatternQueryMode,
  existingHeader: string
): InlineSuggestionItem[] {
  const cacheKey = `templates:${fromCommand}:${timeField}:${categorizationField}:${patternMode}:${existingHeader}`;
  const cached = fromCache<InlineSuggestionItem[]>(cacheKey);
  if (cached) {
    // Update range for cached results since range can change
    return cached.map((item) => ({ ...item, range }));
  }

  const suggestions = getRecommendedQueriesTemplates({
    fromCommand,
    timeField,
    categorizationField,
    patternMode,
    patternsOnly: Boolean(existingHeader),
  }).map((query) => ({
    insertText: existingHeader + query.queryString,
    range,
  }));

  // Cache the templates
  setToCache(cacheKey, suggestions);
  return suggestions;
}

/**
 * Fetches all suggestion sources
 */
async function fetchAllSuggestions(
  source: Awaited<ReturnType<typeof getQuerySource>>,
  timeField: string,
  categorizationField: string | undefined,
  range: InlineSuggestionItem['range'],
  queryText: string,
  callbacks?: ESQLCallbacks
): Promise<InlineSuggestionItem[]> {
  const [extensionSuggestions, historySuggestions, license] = await Promise.all([
    getExtensionSuggestions(queryText, range, callbacks),
    getHistorySuggestions(range, callbacks),
    callbacks?.getLicense?.(),
  ]);

  const patternMode = getPatternQueryMode(license, callbacks?.getActiveProduct?.());
  const templateSuggestions = source.fromCommand
    ? getCachedRecommendedTemplateSuggestions(
        source.fromCommand,
        timeField,
        categorizationField,
        range,
        source.hasApproximation && patternMode === 'approximate' ? 'exact' : patternMode,
        source.header
      )
    : [];

  return [...extensionSuggestions, ...templateSuggestions, ...historySuggestions];
}

/**
 * Gets field information with caching
 */
async function getCachedTimeAndCategorizationFields(
  fromCommand: string,
  callbacks?: ESQLCallbacks
): Promise<{ timeField: string; categorizationField: string | undefined }> {
  const cacheKey = `fields:${fromCommand}`;
  const cached = fromCache<{ timeField: string; categorizationField: string | undefined }>(
    cacheKey
  );

  if (cached) {
    return cached;
  }

  const { getColumnsByType } = getColumnsByTypeRetriever(
    EsqlQuery.fromSrc(fromCommand).ast,
    fromCommand,
    callbacks
  );

  const fieldInfo = await getTimeAndCategorizationFields(getColumnsByType);

  // Cache the field information
  setToCache(cacheKey, fieldInfo);
  return fieldInfo;
}

export async function inlineSuggest(
  fullText: string,
  textBeforeCursor: string,
  range: InlineSuggestionItem['range'],
  callbacks?: ESQLCallbacks
): Promise<{ items: InlineSuggestionItem[] }> {
  try {
    const trimmedText = processQuery(textBeforeCursor).toLowerCase();
    const trimmedFullText = processQuery(fullText).toLowerCase();

    // If the full text is empty, don't show any suggestions
    if (!trimmedFullText) {
      return { items: [] };
    }

    const lastLine = textBeforeCursor.split('\n').pop() ?? '';
    if (!lastLine.trim()) {
      return { items: [] };
    }

    if (lastLine.trim().startsWith('//')) {
      return { items: [] };
    }

    if (trimmedText !== trimmedFullText) {
      // Don't show suggestions if cursor is not at the end of the query
      return { items: [] };
    }

    // Important for recommended queries
    const source = await getQuerySource(textBeforeCursor, callbacks);
    const { timeField, categorizationField } = source.fromCommand
      ? await getCachedTimeAndCategorizationFields(source.fromCommand, callbacks)
      : { timeField: '', categorizationField: undefined };

    // Fetch all suggestions
    const allSuggestions = await fetchAllSuggestions(
      source,
      timeField,
      categorizationField,
      range,
      textBeforeCursor,
      callbacks
    );

    // Process suggestions: remove duplicates, filter by prefix, and trim prefix
    const uniqueSuggestions = removeDuplicates(allSuggestions);
    const filteredSuggestions = filterByPrefix(uniqueSuggestions, trimmedText, fullText);

    const finalSuggestions = filteredSuggestions.map((item) =>
      trimSuggestionPrefix(item, trimmedText.length)
    );

    return { items: finalSuggestions };
  } catch (error) {
    return { items: [] };
  }
}
