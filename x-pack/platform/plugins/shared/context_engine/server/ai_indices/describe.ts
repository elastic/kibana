/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { AiIndexItem, KiTypeCount } from '../../common/http_api/ai_indices';
import {
  ENTITY_TYPE_PREFIX,
  FACT_TYPE_PREFIX,
  RELATIONSHIP_FROM_ATTRIBUTE,
  RELATIONSHIP_KI_TYPE,
  RELATIONSHIP_RELATION_ATTRIBUTE,
  RELATIONSHIP_TO_ATTRIBUTE,
} from '../../common/dreaming';
import { MEMORY_KI_TYPES, takesMemories } from '../../common/memory';
import { describeAiIndexAggregations } from './describe_aggregations';
import { describeAiIndexFields } from './describe_fields';
import { buildExampleQueries, EXCLUDE_MEMORY_KI_TYPES_FILTER } from './example_queries';
import type { AiIndexField, AiIndexTagCount } from './types';

const MEMORY_KI_TYPE_SET: ReadonlySet<string> = new Set(MEMORY_KI_TYPES);

export interface DescribeAiIndexParams {
  esClient: ElasticsearchClient;
  aiIndex: AiIndexItem;
  spaceId: string;
  userId?: string;
  includeMemory: boolean;
}

const fieldLine = ({ path, type, searchable, aggregatable }: AiIndexField): string =>
  [
    `${path}: ${type}`,
    ...(searchable ? ['searchable'] : []),
    ...(aggregatable ? ['aggregatable'] : []),
  ].join(', ');

const headerSection = ({ id, description, dest }: AiIndexItem): string[] => [
  `AI-index registry ID: ${id}`,
  ...(description ? [description] : []),
  `Backing Elasticsearch target (use only in ES|QL queries): ${dest.value}`,
];

const fieldsSection = (fields: AiIndexField[], omittedFieldCount: number): string[] => {
  const heading =
    omittedFieldCount > 0
      ? `Fields (showing ${fields.length} of ${fields.length + omittedFieldCount})`
      : 'Fields';
  return [heading, ...(fields.length > 0 ? fields.map(fieldLine) : ['(none)'])];
};

const semanticFieldsSection = (paths: string[]): string[] =>
  paths.length > 0 ? ['Semantic fields', ...paths] : [];

/** `JSON.stringify` quotes each key, so keys holding spaces, commas or quotes stay unambiguous. */
const countsSection = (heading: string, counts: Array<[key: string, count: number]>): string[] =>
  counts.length > 0
    ? [heading, ...counts.map(([key, count]) => `${JSON.stringify(key)}: ${count}`)]
    : [];

const kiTypeCountsSection = (counts: KiTypeCount[]): string[] =>
  countsSection(
    'Knowledge item types',
    counts
      .filter(({ type }) => !MEMORY_KI_TYPE_SET.has(type))
      .map(({ type, count }) => [type, count])
  );

const tagCountsSection = (counts: AiIndexTagCount[]): string[] =>
  countsSection(
    'Tags',
    counts.map(({ tag, count }) => [tag, count])
  );

const memorySection = (aiIndex: AiIndexItem): string[] => {
  if (!takesMemories(aiIndex)) {
    return [];
  }

  return [
    'Memory',
    'This AI index takes memories. Agents do not write memory to it directly; dreaming may promote session memories into it.',
    `Use platform.context_engine.remember to save a session memory, with \`${aiIndex.id}\` in aiIndexIds so dreaming can promote it into this AI index.`,
    'Use platform.context_engine.forget with the ids returned by remember to forget session memories. It does not change KIs stored in this AI index.',
    `Dreaming stores what it learns as ${FACT_TYPE_PREFIX}<type> and ${ENTITY_TYPE_PREFIX}<type> KIs, linked by ${RELATIONSHIP_KI_TYPE} KIs. Query them like any other KI.`,
    `The attributes of a ${RELATIONSHIP_KI_TYPE} KI hold the ids of the KIs it links, "${RELATIONSHIP_FROM_ATTRIBUTE}" and "${RELATIONSHIP_TO_ATTRIBUTE}", and its type, "${RELATIONSHIP_RELATION_ATTRIBUTE}". Read them with FIELD_EXTRACT. For example, this keeps only the relationships that go from a KI (?id); use "${RELATIONSHIP_TO_ATTRIBUTE}" for the ones that go to it:`,
    `| WHERE type == "${RELATIONSHIP_KI_TYPE}" AND FIELD_EXTRACT(attributes, "${RELATIONSHIP_FROM_ATTRIBUTE}") == ?id`,
    `Older ${MEMORY_KI_TYPES.join(' and ')} KIs may remain. Unless the task specifically calls for them, exclude them from ordinary KI retrieval:`,
    EXCLUDE_MEMORY_KI_TYPES_FILTER,
  ];
};

const exampleQueriesSection = (dest: AiIndexItem['dest'], excludeMemory: boolean): string[] => [
  'Example queries (adapt field names for non-canonical indices)',
  ...buildExampleQueries(dest, { excludeMemory }).flatMap(({ title, esql }) => ['', title, esql]),
];

/** One item per line; sections separated by a blank line; empty sections dropped. */
const renderSections = (sections: string[][]): string =>
  sections
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join('\n'))
    .join('\n\n');

/**
 * Free-form context block for an agent: registry entry, what backing indices expose, and how to
 * query them. Read as current user; counts are space-filtered, and user-filtered when `userId` is set.
 */
export const describeAiIndex = async ({
  esClient,
  aiIndex,
  spaceId,
  userId,
  includeMemory,
}: DescribeAiIndexParams): Promise<string> => {
  const target = aiIndex.dest.value;
  const { fields, allFields, semanticFields, omittedFieldCount } = await describeAiIndexFields({
    esClient,
    target,
  });
  const { kiTypeCounts, tagCounts } = await describeAiIndexAggregations({
    esClient,
    dest: aiIndex.dest,
    spaceId,
    userId,
    fields: allFields,
  });

  return renderSections([
    headerSection(aiIndex),
    fieldsSection(fields, omittedFieldCount),
    semanticFieldsSection(semanticFields),
    kiTypeCountsSection(kiTypeCounts),
    tagCountsSection(tagCounts),
    includeMemory ? memorySection(aiIndex) : [],
    exampleQueriesSection(aiIndex.dest, includeMemory),
  ]);
};
