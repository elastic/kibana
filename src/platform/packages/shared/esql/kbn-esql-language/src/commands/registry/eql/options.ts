/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';

interface EqlOption {
  name: string;
  valueType: 'integer' | 'keyword' | 'boolean';
  /** The accepted values of a `keyword` option, empty when any value is accepted. */
  values: readonly string[];
  description: string;
}

/**
 * The `WITH` options of EQL: the source of both its validation and its autocomplete.
 * `size` comes first because the EQL engine returns only 10 matches without it.
 */
export const EQL_OPTIONS: readonly EqlOption[] = [
  {
    name: 'size',
    valueType: 'integer',
    values: [],
    description: i18n.translate('esqlLanguage.commands.eql.options.sizeDescription', {
      defaultMessage:
        'Maximum number of events, or of sequences and samples, to return. Defaults to 10.',
    }),
  },
  {
    name: 'fetch_size',
    valueType: 'integer',
    values: [],
    description: i18n.translate('esqlLanguage.commands.eql.options.fetchSizeDescription', {
      defaultMessage:
        'Number of events to search at a time for sequence and sample queries. Defaults to 1000.',
    }),
  },
  {
    name: 'timestamp_field',
    valueType: 'keyword',
    values: [],
    description: i18n.translate('esqlLanguage.commands.eql.options.timestampFieldDescription', {
      defaultMessage: 'Field used to sort events by time. Defaults to @timestamp.',
    }),
  },
  {
    name: 'tiebreaker_field',
    valueType: 'keyword',
    values: [],
    description: i18n.translate('esqlLanguage.commands.eql.options.tiebreakerFieldDescription', {
      defaultMessage: 'Field used to sort events with the same timestamp.',
    }),
  },
  {
    name: 'event_category_field',
    valueType: 'keyword',
    values: [],
    description: i18n.translate('esqlLanguage.commands.eql.options.eventCategoryFieldDescription', {
      defaultMessage: 'Field that holds the event category. Defaults to event.category.',
    }),
  },
  {
    name: 'result_position',
    valueType: 'keyword',
    values: ['head', 'tail'],
    description: i18n.translate('esqlLanguage.commands.eql.options.resultPositionDescription', {
      defaultMessage:
        'Return matches from the start (head) or the end (tail) of the timeline. Defaults to tail.',
    }),
  },
  {
    name: 'allow_partial_sequence_results',
    valueType: 'boolean',
    values: [],
    description: i18n.translate(
      'esqlLanguage.commands.eql.options.allowPartialSequenceResultsDescription',
      {
        defaultMessage: 'Return the sequences found on the remaining shards when a shard fails.',
      }
    ),
  },
  {
    name: 'max_samples_per_key',
    valueType: 'integer',
    values: [],
    description: i18n.translate('esqlLanguage.commands.eql.options.maxSamplesPerKeyDescription', {
      defaultMessage: 'Maximum number of samples to return for each set of join keys.',
    }),
  },
];

/**
 * The options in the format that `validateMap` reads. The translated descriptions are left out:
 * `validateMap` does not use them, and a single quote in one would break the format.
 */
export const EQL_MAP_DEFINITION = EQL_OPTIONS.map(
  ({ name, valueType, values }) =>
    `{name='${name}', ${values.length > 0 ? `values=[${values.join(', ')}], ` : ''}type=[${valueType}]}`
).join('');

/** The target goes before the query string; Elasticsearch rejects it as an option. */
export const EQL_INDICES_OPTION = 'indices';

/** The metadata fields an EQL response carries for each event. */
export const EQL_METADATA_FIELDS = ['_index', '_id', '_source'];

/** The columns that `sequence` and `sample` queries put before the mapped fields. */
export const EQL_SEQUENCE_COLUMNS = [
  { name: '_sequence', type: 'long' },
  { name: '_sequence_stage', type: 'integer' },
  { name: 'join_keys', type: 'keyword' },
] as const;

const SEQUENCE_OR_SAMPLE_QUERY_REGEX = /^\s*(?:sequence|sample)\b/i;

/** Whether the EQL query returns matches of several events, which adds the sequence columns. */
export const isSequenceOrSampleQuery = (eqlQuery: string): boolean =>
  SEQUENCE_OR_SAMPLE_QUERY_REGEX.test(eqlQuery);
