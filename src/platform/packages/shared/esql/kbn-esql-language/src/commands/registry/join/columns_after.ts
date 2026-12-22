/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { uniqBy } from 'lodash';
import type { ESQLCommand } from '@elastic/esql/types';
import type { ESQLColumnData, UnmappedFieldsStrategy } from '../types';
import { columnsAfter as columnsAfterFrom } from '../from/columns_after';
import { getJoinTargetQuery, supportsRegularJoinTarget } from './utils';
import type { IAdditionalFields } from '../registry';

export const columnsAfter = async (
  command: ESQLCommand,
  previousColumns: ESQLColumnData[],
  query: string,
  additionalFields: IAdditionalFields,
  unmappedFieldsStrategy?: UnmappedFieldsStrategy
): Promise<ESQLColumnData[]> => {
  let joinFields: ESQLColumnData[];
  if (supportsRegularJoinTarget(command)) {
    const target = getJoinTargetQuery(command, additionalFields.namedSubqueries);
    if (!target) return previousColumns;

    joinFields = await columnsAfterFrom(
      target.commands[0],
      [],
      query,
      additionalFields,
      unmappedFieldsStrategy
    );
  } else {
    joinFields = await additionalFields.fromJoin(command);
  }

  return uniqBy([...(joinFields ?? []), ...previousColumns], 'name');
};
