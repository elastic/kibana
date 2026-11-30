/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HeatLevel } from '../shared/profile_heat';
import { heatLevel } from '../shared/profile_heat';
import type { QueryHeat } from './map_operators_to_commands';

/** Where one command of a query spent its time, and where the command is in the query text. */
export interface QueryProfileHeatCommand {
  /** Offset of the first character of the command in `QueryProfileHeat.query`. */
  start: number;
  /** Offset just after the last character of the command. */
  end: number;
  /** Share of the operator time, from 0 to 1. */
  share: number;
  /** How much attention the share deserves, the same as the rows of the By command tab show. */
  level: HeatLevel;
  /** Operators that took the time, slowest first. */
  operators: string[];
}

/** What an editor needs to show where a query spent its time, next to its commands. */
export interface QueryProfileHeat {
  /** The query text the heat was measured on. It only describes that exact text. */
  query: string;
  commands: QueryProfileHeatCommand[];
}

/** Builds the heat of a query from the shares of its commands, or nothing when none took time. */
export const buildQueryProfileHeat = (
  { commands }: QueryHeat,
  query: string
): QueryProfileHeat | undefined => {
  const withTime = commands.filter(({ share }) => share > 0);
  return withTime.length > 0
    ? {
        query,
        commands: withTime.map(({ command, share, operators }) => ({
          start: command.start,
          end: command.end,
          share,
          level: heatLevel(share),
          operators,
        })),
      }
    : undefined;
};
