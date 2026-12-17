/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  decodeJourneyStep,
  encodeJourneyStep,
  JOURNEY_COLUMN_NODES,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_OTHER_NODE_ID,
  type ApplicationJourneyResponse,
  type JourneyColumnData,
  type JourneyDirection,
  type JourneyLinkData,
  type JourneyNodeData,
  type JourneyStep,
} from '../../../common/journeys';
import type { JourneySessionRow } from './journey_queries';

export interface BuildJourneyOptions {
  direction: JourneyDirection;
  /** From each session's entry, or back from its exit, when unset. */
  anchor?: JourneyStep;
  /** The steps of the journey, the anchor's included. */
  steps: number;
  /** Whether a step that repeats the one before it, e.g. a reload, is one step. */
  combineRepeated: boolean;
}

const valuesOf = (steps: JourneySessionRow['steps']): string[] => {
  if (steps === null || steps === undefined) {
    return [];
  }
  return Array.isArray(steps) ? steps : [steps];
};

const withoutRepeats = (steps: readonly string[]): string[] =>
  steps.filter((step, index) => index === 0 || step !== steps[index - 1]);

/**
 * A session's path, from the anchor in the journey's direction and at most `steps` long, or
 * `undefined` when its steps don't reach the anchor. Events of the same time can come in any order,
 * so the anchor is looked for rather than taken to be first.
 */
const pathOf = (
  row: JourneySessionRow,
  { anchor, steps, combineRepeated }: BuildJourneyOptions
): string[] | undefined => {
  const values = valuesOf(row.steps);
  const from = anchor ? values.indexOf(encodeJourneyStep(anchor)) : 0;
  if (from < 0 || values.length === 0) {
    return undefined;
  }
  const fromAnchor = values.slice(from);
  return (combineRepeated ? withoutRepeats(fromAnchor) : fromAnchor).slice(0, steps);
};

/** The steps of a column the most sessions went through, the others as one node. */
const columnNodes = (
  counts: Map<string, number>
): { nodes: JourneyNodeData[]; shown: Set<string> } => {
  const sorted = [...counts].sort(
    ([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b)
  );
  const fits = sorted.length <= JOURNEY_COLUMN_NODES;
  const ownNodes = fits ? sorted : sorted.slice(0, JOURNEY_COLUMN_NODES - 1);
  const others = fits ? [] : sorted.slice(JOURNEY_COLUMN_NODES - 1);
  const nodes: JourneyNodeData[] = ownNodes.map(([id, sessions]) => ({
    id,
    step: decodeJourneyStep(id),
    sessions,
  }));
  if (others.length > 0) {
    nodes.push({
      id: JOURNEY_OTHER_NODE_ID,
      sessions: others.reduce((total, [, sessions]) => total + sessions, 0),
      otherSteps: others.length,
    });
  }
  return { nodes, shown: new Set(ownNodes.map(([id]) => id)) };
};

const increment = <TKey>(counts: Map<TKey, number>, key: TKey) =>
  counts.set(key, (counts.get(key) ?? 0) + 1);

/**
 * The columns and links of a journey from its sessions' steps (`journeyQuery`'s rows): each
 * session's path is laid from the anchor's column, the first of a journey that starts with it and
 * the last of one that ends with it. A column shows the steps of the most sessions and one node for
 * the others; a link joins the nodes of two columns side by side.
 */
export const buildJourney = (
  rows: readonly JourneySessionRow[],
  options: BuildJourneyOptions
): ApplicationJourneyResponse => {
  const startsWith = options.direction === 'startsWith';
  const paths: string[][] = [];
  let cappedSessions = 0;
  for (const row of rows) {
    const path = pathOf(row, options);
    if (path) {
      // In time order: a journey that ends with the anchor reads each session back from it.
      paths.push(startsWith ? path : path.reverse());
      if (row.events > JOURNEY_MAX_SESSION_EVENTS && path.length < options.steps) {
        cappedSessions++;
      }
    }
  }

  const columnCount = Math.max(0, ...paths.map((path) => path.length));
  // A journey that ends with the anchor has the anchor in its last column, so each path ends there.
  const columnOf = (path: readonly string[], index: number) =>
    startsWith ? index : columnCount - path.length + index;

  const counts = Array.from({ length: columnCount }, () => new Map<string, number>());
  for (const path of paths) {
    path.forEach((step, index) => increment(counts[columnOf(path, index)], step));
  }
  const built = counts.map(columnNodes);
  const nodeIdOf = (column: number, step: string) =>
    built[column].shown.has(step) ? step : JOURNEY_OTHER_NODE_ID;

  const linkCounts = new Map<string, number>();
  for (const path of paths) {
    for (let index = 0; index + 1 < path.length; index++) {
      const column = columnOf(path, index);
      const source = nodeIdOf(column, path[index]);
      const target = nodeIdOf(column + 1, path[index + 1]);
      increment(linkCounts, JSON.stringify([column, source, target]));
    }
  }
  const links: JourneyLinkData[] = [...linkCounts].map(([key, sessions]) => {
    const [sourceColumn, source, target] = JSON.parse(key) as [number, string, string];
    return { sourceColumn, source, targetColumn: sourceColumn + 1, target, sessions };
  });

  const anchorColumn = startsWith ? 0 : columnCount - 1;
  const columns: JourneyColumnData[] = built.map(({ nodes }, index) => ({
    offset: index - anchorColumn,
    sessions: nodes.reduce((total, { sessions }) => total + sessions, 0),
    nodes,
  }));

  return {
    columns,
    links,
    sessions: paths.length,
    matchingSessions: rows[0]?.matching_sessions ?? 0,
    cappedSessions,
  };
};
