/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import { getSampleDocumentsEsql } from '@kbn/ai-tools';
import { ERROR_LOGS_FEATURE_TYPE } from '@kbn/significant-events-schema';
import { uniq, uniqBy } from 'lodash';
import type { ComputedFeatureGenerator } from './types';
import { formatRawDocument } from '../utils/format_raw_document';
import {
  ERROR_DETAIL_FIELDS,
  getErrorLogSamples,
  LOG_MESSAGE_FIELDS,
  NO_ERROR_LOG_SAMPLES,
} from './error_log_samples';

const SAMPLE_SIZE = 5;
const FALLBACK_CANDIDATES = SAMPLE_SIZE * 5;
const ERROR_KEYWORDS = ['error', 'exception'] as const;

const ERROR_LOG_KEEP_FIELDS_LIST = [
  '@timestamp',
  ...LOG_MESSAGE_FIELDS,
  'log.level',
  'severity_text',
  'severity_number',
  'error.type',
  'error.message',
  'exception.type',
  'exception.message',
  'event.outcome',
  'service.name',
] as const;

const ERROR_LOG_KEEP_FIELDS = new Set<string>(ERROR_LOG_KEEP_FIELDS_LIST);

const OTEL_FIELD_PREFIX = /^(?:resource\.)?attributes\./;
const ERROR_LOG_COLUMNS = ERROR_LOG_KEEP_FIELDS_LIST.flatMap((field) => [
  field,
  `attributes.${field}`,
  `resource.attributes.${field}`,
]);

export const pickErrorLogFields = (fields: Record<string, unknown>): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (ERROR_LOG_KEEP_FIELDS.has(key.replace(OTEL_FIELD_PREFIX, ''))) {
      result[key] = value;
    }
  }
  return result;
};

// Keyword mappings are case-sensitive, and OTel defines four levels per severity band.
const ERROR_LEVELS = ['ERROR', 'Error', 'error', 'FATAL', 'Fatal', 'fatal']
  .flatMap((level) => [level, `${level}2`, `${level}3`, `${level}4`])
  .join(' OR ');

// KQL resolves union-typed log.level per index without a cast blocking OR pushdown.
const ERROR_LEVEL_KQL = [
  `log.level:(${ERROR_LEVELS})`,
  `severity_text:(${ERROR_LEVELS})`,
  'severity_number >= 17',
].join(' OR ');
const ERROR_KQL = [
  ERROR_LEVEL_KQL,
  ...LOG_MESSAGE_FIELDS.flatMap((field) => ERROR_KEYWORDS.map((keyword) => `${field}:${keyword}`)),
].join(' OR ');
// Excluding a field that was never categorized would drop errors no pattern can represent.
const levelOnlyKql = (categorizedFields: readonly string[]) =>
  [`(${ERROR_LEVEL_KQL})`, ...categorizedFields.map((field) => `NOT ${field}:*`)].join(' AND ');

const sampleKey = (fields: Record<string, unknown>): string => {
  const normalized = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key.replace(OTEL_FIELD_PREFIX, ''), value])
  );
  return JSON.stringify([
    normalized['service.name'],
    LOG_MESSAGE_FIELDS.map((field) => normalized[field]).filter(Boolean),
    normalized['error.type'] ?? normalized['exception.type'],
    uniq(ERROR_DETAIL_FIELDS.map((field) => fields[field] ?? normalized[field]).filter(Boolean)),
  ]);
};

const formatSamples = (hits: Array<SearchHit<Record<string, unknown>>>) =>
  uniqBy(
    hits.flatMap((hit) => {
      const fields = formatRawDocument({ hit, priorityFields: ERROR_LOG_KEEP_FIELDS_LIST })?.fields;
      return fields ? [pickErrorLogFields(fields)] : [];
    }),
    sampleKey
  );

export const errorLogsGenerator: ComputedFeatureGenerator = {
  type: ERROR_LOGS_FEATURE_TYPE,

  description: 'Representative error logs extracted from the source',

  llmInstructions: `Contains logs with log.level or OTel severity_text in the ERROR or FATAL range, severity_number >= 17, or messages containing error/exception keywords.
Use the \`properties.samples\` array to see actual error log entries. Samples prioritize distinct patterns in the log body, error message, and exception message. Do not infer frequency from the number of examples.
This is useful for understanding error patterns, identifying recurring issues, and diagnosing problems in the system.`,

  generate: async (options) => {
    const { target, start, end, esClient, signal, logger } = options;
    signal.throwIfAborted();
    const { hits, categorizedFields } = await getErrorLogSamples({
      ...options,
      kql: ERROR_KQL,
      size: SAMPLE_SIZE,
      keepFields: ERROR_LOG_COLUMNS,
    }).catch((error) => {
      signal.throwIfAborted();
      logger.warn(`Error log pattern sampling failed; using random candidates: ${error}`);
      return NO_ERROR_LOG_SAMPLES;
    });
    signal.throwIfAborted();
    const samples = formatSamples(hits);
    if (samples.length < SAMPLE_SIZE) {
      const fallback = await getSampleDocumentsEsql({
        esClient,
        index: target.samplingSource,
        start,
        end,
        sampleSize: FALLBACK_CANDIDATES,
        kql: samples.length ? levelOnlyKql(categorizedFields) : ERROR_KQL,
        abortSignal: signal,
      }).catch((error) => {
        signal.throwIfAborted();
        if (!samples.length) throw error;
        logger.warn(`Level-only error sampling failed: ${error}`);
        return { hits: [] };
      });
      samples.push(...formatSamples(fallback.hits));
    }

    return { samples: samples.slice(0, SAMPLE_SIZE) };
  },
};
