/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { Builder, isOptionNode, isStringLiteral } from '@elastic/esql';
import type { ESQLAstEqlCommand, ESQLCommand } from '@elastic/esql/types';
import type { ESQLColumnData } from '../types';
import type { IAdditionalFields } from '../registry';
import { EQL_SEQUENCE_COLUMNS, isSequenceOrSampleQuery } from './options';

/**
 * Whether the EQL command can return the sequence columns. A query parameter can hold a
 * `sequence` or `sample` query, so its columns are kept rather than reported as unknown.
 */
export const hasSequenceColumns = ({ query }: ESQLAstEqlCommand): boolean => {
  if (!query) {
    return false;
  }
  return isStringLiteral(query) ? isSequenceOrSampleQuery(query.valueUnquoted) : true;
};

/**
 * The columns are those `FROM` returns for the same targets and metadata, as Elasticsearch
 * resolves them from the same mappings. `sequence` and `sample` queries put their match columns
 * first, which hide mapped fields of the same name.
 */
export const columnsAfter = async (
  command: ESQLCommand,
  _previousColumns: ESQLColumnData[], // always empty for a source command
  _query: string,
  additionalFields: IAdditionalFields
): Promise<ESQLColumnData[]> => {
  const eqlCommand = command as ESQLAstEqlCommand;
  const { sources } = eqlCommand;

  if (sources.length === 0) {
    return [];
  }

  const metadataOptions = command.args
    .filter(isOptionNode)
    .filter(({ name }) => name === 'metadata');
  const fromCommand = Builder.command({
    name: 'from',
    args: [...sources, ...metadataOptions],
  });
  const fields: ESQLColumnData[] = await additionalFields.fromFrom(fromCommand);

  if (!hasSequenceColumns(eqlCommand)) {
    return fields;
  }

  const sequenceColumns: ESQLColumnData[] = EQL_SEQUENCE_COLUMNS.map(({ name, type }) => ({
    name,
    type,
    userDefined: false,
  }));
  const sequenceColumnNames = new Set<string>(EQL_SEQUENCE_COLUMNS.map(({ name }) => name));

  return [...sequenceColumns, ...fields.filter(({ name }) => !sequenceColumnNames.has(name))];
};
