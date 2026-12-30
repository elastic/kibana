/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Walker, isColumn } from '@elastic/esql';
import type { ESQLCommand } from '@elastic/esql/types';

// The parser lowercases command names. Unknown commands must stay outside these allowlists.
export const COLUMN_PROJECTIONS: ReadonlySet<string> = new Set(['keep', 'drop']);
export const OUTPUT_ONLY_COMMANDS: ReadonlySet<string> = new Set([...COLUMN_PROJECTIONS, 'sort']);
// LIMIT preserves column meaning but changes the population, so it cannot be ignored for counts.
export const SHAPING_COMMANDS: ReadonlySet<string> = new Set([...OUTPUT_ONLY_COMMANDS, 'limit']);

export const readsTimestamp = (command: ESQLCommand): boolean =>
  Walker.find(command, (node) => isColumn(node) && node.parts.join('.') === '@timestamp') !==
  undefined;
