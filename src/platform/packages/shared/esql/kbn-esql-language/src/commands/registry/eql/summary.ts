/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLAstEqlCommand, ESQLCommand } from '@elastic/esql/types';
import type { ESQLCommandSummary } from '../types';
import { hasSequenceColumns } from './columns_after';
import { EQL_SEQUENCE_COLUMNS } from './options';

export const summary = (command: ESQLCommand): ESQLCommandSummary => {
  const eqlCommand = command as ESQLAstEqlCommand;
  const metadataColumns = (eqlCommand.metadataFields ?? []).map(({ name }) => name).filter(Boolean);

  return {
    newColumns: new Set(
      hasSequenceColumns(eqlCommand) ? EQL_SEQUENCE_COLUMNS.map(({ name }) => name) : []
    ),
    metadataColumns: new Set(metadataColumns),
  };
};
