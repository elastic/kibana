/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Parser } from '@elastic/esql';
import { INDEX_PATTERN_COMMANDS } from '@kbn/esql-language';

export function getESQLWithSafeLimit(esql: string, limit: number): string {
  const { root } = Parser.parse(esql);
  const sourceCommand = root.commands.find(({ name }) => INDEX_PATTERN_COMMANDS.includes(name));
  if (!sourceCommand) {
    return esql;
  }

  let sortCommandIndex = -1;
  const sortCommand = root.commands.find(({ name }, index) => {
    sortCommandIndex = index;
    return name === 'sort';
  });

  const commandBeforeLimit = sortCommand && sortCommandIndex === 1 ? sortCommand : sourceCommand;
  // Split at the offset, not by text: a LET in the header can repeat the same commands.
  const end = commandBeforeLimit.location.max + 1;

  return `${esql.slice(0, end)} \n| LIMIT ${limit}${esql.slice(end)}`;
}
