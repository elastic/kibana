/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  JOURNEY_COLUMN_NODES,
  JOURNEY_ENTRY_NODE_ID,
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_LIMIT_NODE_IDS,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_OTHER_NODE_ID,
  isJourneyLimitNode,
  type ApplicationJourneyResponse,
  type JourneyBoundary,
  type JourneyColumnData,
  type JourneyComparisonData,
  type JourneyDirection,
  type JourneyLimit,
  type JourneyLinkData,
  type JourneyNodeData,
  type JourneyNodeRef,
} from '../../../common/journeys';
import {
  decodeJourneyStep,
  encodeJourneyStep,
  type JourneyStep,
} from '../../../common/analysis/step';
import { decodeStepEvent, type JourneySessionRow, type StepEvent } from './journey_queries';

export interface BuildJourneyOptions {
  direction: JourneyDirection;
  /** From each session's entry, or back from its exit, when unset. */
  anchor?: JourneyStep;
  /** The steps of the journey, the anchor's included. */
  steps: number;
  /** Every click as a step; otherwise only a click on the anchor's element, if it is one. */
  includeClicks?: boolean;
  /** Whether a step that repeats the one before it, e.g. a reload, is one step. */
  combineRepeated: boolean;
  /** Only the sessions that went through each of these nodes. */
  through?: readonly JourneyNodeRef[];
}

/** A step of a session's path: where it was, in which column, and from when. */
export interface PathStep {
  /** The encoded step. */
  id: string;
  /** Steps from the anchor. */
  offset: number;
  /** When the session got there, in epoch milliseconds. */
  at: number;
  /** The page it happened on, as a page step; unset for an event without a URL. */
  page?: string;
  /** When it went on to its next step, unless that is past what was read. */
  until?: number;
  /** The session's last step: every event of it was read, and it had no step after this one. */
  ended?: true;
  /**
   * For a page load, when the session got to the step before it, or 0 when it had none: EDOT
   * Browser logs a page load's navigation once the page is parsed, so the page's events start
   * earlier. Unset for any other step, and when the step before it is on the same page or was not
   * read.
   */
  loadingSince?: number;
}

/** A session's path through a journey, in time order. */
export interface SessionPath {
  session: string;
  steps: PathStep[];
  /**
   * The offset of its exit or entry node, when the session ended or started within the journey or
   * right past its last step.
   */
  boundaryOffset?: number;
  /**
   * Where the journey stops showing the session, when it did not end or start there: in the column
   * past its last step when it went on, or where its steps were no longer read.
   */
  limit?: { kind: JourneyLimit; offset: number };
}

/** A column of a journey with its nodes, and the steps that have nodes of their own. */
interface ModelColumn extends JourneyColumnData {
  shown: Set<string>;
}

/** A journey as its routes read it: its sessions' paths and its columns. */
export interface JourneyModel {
  boundary: JourneyBoundary;
  paths: SessionPath[];
  columns: ModelColumn[];
  matchingSessions: number;
  cappedSessions: number;
}

const valuesOf = <T>(values: T | T[] | null | undefined): T[] => {
  if (values === null || values === undefined) {
    return [];
  }
  return Array.isArray(values) ? values : [values];
};

const increment = <TKey>(counts: Map<TKey, number>, key: TKey) =>
  counts.set(key, (counts.get(key) ?? 0) + 1);

const isPageStep = ({ id }: StepEvent) => id.startsWith('page:');

/**
 * Events of one millisecond in the order they most likely happened: each page step, by its id, with
 * the events on its page after it, and before them the events on another page, such as a click
 * that led to one of these pages.
 */
const sameTimeOrder = (events: readonly StepEvent[]): StepEvent[] => {
  const byId = (a: StepEvent, b: StepEvent) => a.id.localeCompare(b.id);
  const pages = events.filter(isPageStep).sort(byId);
  const others = events.filter((event) => !isPageStep(event)).sort(byId);
  const onPage = (page: string) => others.filter((event) => event.page === page);
  return [
    ...others.filter((event) => !pages.some(({ id }) => id === event.page)),
    ...pages.flatMap((pageStep, index) =>
      // A page step that repeats one before it in the millisecond has no events of its own.
      pages.findIndex(({ id }) => id === pageStep.id) === index
        ? [pageStep, ...onPage(pageStep.id)]
        : [pageStep]
    ),
  ];
};

/**
 * The events in the journey's direction: forward in time, or back in time. ES gives the events of
 * the same millisecond in any order, which would differ from read to read, so they are put in the
 * order of `sameTimeOrder`.
 */
const inJourneyOrder = (events: readonly StepEvent[], forward: boolean): StepEvent[] => {
  const byTime = new Map<number, StepEvent[]>();
  for (const event of events) {
    byTime.set(event.at, [...(byTime.get(event.at) ?? []), event]);
  }
  return [...byTime]
    .sort(([a], [b]) => (forward ? a - b : b - a))
    .flatMap(([, group]) => {
      if (group.length === 1) {
        return group;
      }
      const ordered = sameTimeOrder(group);
      return forward ? ordered : ordered.reverse();
    });
};

/**
 * A session's path, from the anchor in the journey's direction and at most `steps` long, or
 * `undefined` when its steps don't reach the anchor. An event of the same time can come before the
 * anchor, so the anchor is looked for rather than taken to be first. A session ended (or started)
 * within the journey, or right past its last step, when every event of it was read and it has no
 * more steps than the journey; otherwise it went on past the journey, or its steps past the events
 * read are unknown.
 */
const pathOf = (
  row: JourneySessionRow,
  { direction, anchor, steps, combineRepeated }: BuildJourneyOptions
): { path: SessionPath; capped: boolean } | undefined => {
  const forward = direction === 'startsWith';
  const events = inJourneyOrder(
    valuesOf(row.step_events).flatMap((packed) => {
      const event = decodeStepEvent(packed);
      return event ? [event] : [];
    }),
    forward
  );
  const from = anchor ? events.findIndex(({ id }) => id === encodeJourneyStep(anchor)) : 0;
  if (from < 0 || events.length === 0) {
    return undefined;
  }
  // In the journey's direction: forward in time from the anchor, or back in time from it.
  const read: StepEvent[] = [];
  for (const event of events.slice(from)) {
    if (!combineRepeated || read.length === 0 || read[read.length - 1].id !== event.id) {
      read.push(event);
    }
  }
  const isComplete = row.events <= JOURNEY_MAX_SESSION_EVENTS;
  // Forward, the first step read is the session's first, or its first time at the anchor, so no
  // event before it was on its page. Backward, a capped read can have left out such a step.
  const loadingSinceOf = (index: number, page: string | undefined): number | undefined => {
    const previous = forward ? read[index - 1] : read[index + 1];
    if (!previous) {
      return forward || isComplete ? 0 : undefined;
    }
    return previous.page === page ? undefined : previous.at;
  };
  const kept = read.slice(0, steps);
  const pathSteps: PathStep[] = kept.map(({ id, at, page, isLoad }, index) => {
    // The next step in time: the next one read forward, the one read before it backward.
    const next = forward ? read[index + 1] : read[index - 1];
    const loadingSince = isLoad ? loadingSinceOf(index, page) : undefined;
    // Read back from the anchor, the session can go on after it, unread.
    const ended = forward && isComplete && !next;
    return {
      id,
      at,
      page,
      until: next?.at,
      offset: forward ? index : -index,
      ...(ended ? { ended: true as const } : {}),
      ...(loadingSince !== undefined ? { loadingSince } : {}),
    };
  });
  const sign = forward ? 1 : -1;
  // Every step of it was read, and the journey has room for them, so it ended (or started) there.
  const hasBoundary = isComplete && read.length <= steps;
  // Otherwise, a step past the journey's last one was read, or its steps were no longer read.
  const limitOf = (): SessionPath['limit'] => {
    if (hasBoundary) {
      return undefined;
    }
    return read.length > steps
      ? { kind: 'continues', offset: sign * steps }
      : { kind: 'cutOff', offset: sign * read.length };
  };
  const limit = limitOf();
  return {
    path: {
      session: row.session,
      steps: forward ? pathSteps : pathSteps.reverse(),
      boundaryOffset: hasBoundary ? sign * read.length : undefined,
      ...(limit && { limit }),
    },
    capped: !isComplete && kept.length < steps,
  };
};

const matchesNode = (
  path: SessionPath,
  { offset, id }: JourneyNodeRef,
  columnOf: (offset: number) => ModelColumn | undefined
): boolean => {
  if (id === JOURNEY_EXIT_NODE_ID || id === JOURNEY_ENTRY_NODE_ID) {
    return path.boundaryOffset === offset;
  }
  if (isJourneyLimitNode(id)) {
    return (
      path.limit !== undefined &&
      path.limit.offset === offset &&
      JOURNEY_LIMIT_NODE_IDS[path.limit.kind] === id
    );
  }
  const step = path.steps.find((candidate) => candidate.offset === offset);
  if (!step) {
    return false;
  }
  return id === JOURNEY_OTHER_NODE_ID ? !columnOf(offset)?.shown.has(step.id) : step.id === id;
};

/** The limits a column shows nodes of, in the order it shows them. */
const LIMITS: readonly JourneyLimit[] = ['continues', 'cutOff'];

/**
 * The steps of a column the most sessions went through, the others as one node, then a boundary,
 * and then the sessions the journey stops showing there (`SessionPath['limit']`).
 */
const columnOfPaths = (
  offset: number,
  paths: readonly SessionPath[],
  boundary: JourneyBoundary
): ModelColumn => {
  const counts = new Map<string, number>();
  const limits = new Map<JourneyLimit, number>();
  let boundarySessions = 0;
  for (const path of paths) {
    const step = path.steps.find((candidate) => candidate.offset === offset);
    if (step) {
      increment(counts, step.id);
    } else if (path.boundaryOffset === offset) {
      boundarySessions++;
    } else if (path.limit?.offset === offset) {
      increment(limits, path.limit.kind);
    }
  }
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
  if (boundarySessions > 0) {
    nodes.push({
      id: boundary === 'exit' ? JOURNEY_EXIT_NODE_ID : JOURNEY_ENTRY_NODE_ID,
      sessions: boundarySessions,
      boundary,
    });
  }
  for (const limit of LIMITS) {
    const sessions = limits.get(limit) ?? 0;
    if (sessions > 0) {
      nodes.push({ id: JOURNEY_LIMIT_NODE_IDS[limit], sessions, limit });
    }
  }
  return {
    offset,
    sessions: nodes.reduce((total, { sessions }) => total + sessions, 0),
    nodes,
    shown: new Set(ownNodes.map(([id]) => id)),
  };
};

/** The columns of the paths, from the earliest offset any of them reaches to the latest. */
const columnsOf = (paths: readonly SessionPath[], boundary: JourneyBoundary): ModelColumn[] => {
  const offsets = paths.flatMap(({ steps, boundaryOffset, limit }) => [
    ...steps.map(({ offset }) => offset),
    ...(boundaryOffset === undefined ? [] : [boundaryOffset]),
    ...(limit === undefined ? [] : [limit.offset]),
  ]);
  if (offsets.length === 0) {
    return [];
  }
  const first = Math.min(...offsets);
  const last = Math.max(...offsets);
  return Array.from({ length: last - first + 1 }, (_, index) =>
    columnOfPaths(first + index, paths, boundary)
  );
};

/**
 * A journey from its sessions' steps (`journeyQuery`'s rows): each session's path laid from the
 * anchor's column, the first of a journey that starts with it and the last of one that ends with
 * it, with the node of the sessions that ended (or started) where they did. Narrowed to the sessions
 * through each node of `through` in turn, each as the journey narrowed by the nodes before it shows
 * it: the chart it was picked from, which ranks its own steps and folds the rest into one node.
 */
export const modelJourney = (
  rows: readonly JourneySessionRow[],
  options: BuildJourneyOptions
): JourneyModel => {
  const boundary: JourneyBoundary = options.direction === 'startsWith' ? 'exit' : 'entry';
  const read = rows.flatMap((row) => {
    const path = pathOf(row, options);
    return path ? [path] : [];
  });
  const through = options.through ?? [];
  const keep = through.reduce((kept, node) => {
    // Only the node of the other steps depends on what its chart shows.
    const columns =
      node.id === JOURNEY_OTHER_NODE_ID
        ? columnsOf(
            kept.map(({ path }) => path),
            boundary
          )
        : [];
    const columnAt = (offset: number) => columns.find((column) => column.offset === offset);
    return kept.filter(({ path }) => matchesNode(path, node, columnAt));
  }, read);
  const paths = keep.map(({ path }) => path);
  return {
    boundary,
    paths,
    columns: columnsOf(paths, boundary),
    matchingSessions: rows[0]?.matching_sessions ?? 0,
    cappedSessions: keep.filter(({ capped }) => capped).length,
  };
};

/** A link of a journey's chart and the sessions that moved along it, with the steps they moved between. */
export interface LinkMoves {
  /** The index of the source's column in the model's columns; the target's is the next. */
  sourceColumn: number;
  source: string;
  target: string;
  /**
   * The step each session left, unset for one from an entry, and the step it got to, unset for one
   * to an exit; `wentBack` when that is the step it was on before the one it left. Between a step
   * and a limit (`SessionPath['limit']`), only the step is set.
   */
  moves: Array<{ session: string; from?: PathStep; to?: PathStep; wentBack?: true }>;
}

/** The links of a journey's chart, each with its sessions' moves along it. */
export const linkMovesOf = ({ paths, columns, boundary }: JourneyModel): LinkMoves[] => {
  const first = columns[0]?.offset ?? 0;
  const nodeIdOf = (offset: number, step: string) =>
    columns[offset - first]?.shown.has(step) ? step : JOURNEY_OTHER_NODE_ID;
  const boundaryId = boundary === 'exit' ? JOURNEY_EXIT_NODE_ID : JOURNEY_ENTRY_NODE_ID;
  const links = new Map<string, LinkMoves>();
  const add = (
    sourceOffset: number,
    source: string,
    target: string,
    move: LinkMoves['moves'][number]
  ) => {
    const key = JSON.stringify([sourceOffset - first, source, target]);
    const link = links.get(key) ?? {
      sourceColumn: sourceOffset - first,
      source,
      target,
      moves: [],
    };
    link.moves.push(move);
    links.set(key, link);
  };
  for (const { session, steps, boundaryOffset, limit } of paths) {
    steps.slice(1).forEach((step, index) => {
      const previous = steps[index];
      add(previous.offset, nodeIdOf(previous.offset, previous.id), nodeIdOf(step.offset, step.id), {
        session,
        from: previous,
        to: step,
        ...(index > 0 && steps[index - 1].id === step.id && { wentBack: true as const }),
      });
    });
    if (boundaryOffset !== undefined && steps.length > 0) {
      if (boundary === 'exit') {
        const last = steps[steps.length - 1];
        add(last.offset, nodeIdOf(last.offset, last.id), boundaryId, { session, from: last });
      } else {
        const [firstStep] = steps;
        add(boundaryOffset, boundaryId, nodeIdOf(firstStep.offset, firstStep.id), {
          session,
          to: firstStep,
        });
      }
    }
    if (limit && steps.length > 0) {
      const limitId = JOURNEY_LIMIT_NODE_IDS[limit.kind];
      if (boundary === 'exit') {
        const last = steps[steps.length - 1];
        add(last.offset, nodeIdOf(last.offset, last.id), limitId, { session, from: last });
      } else {
        const [firstStep] = steps;
        add(limit.offset, limitId, nodeIdOf(firstStep.offset, firstStep.id), {
          session,
          to: firstStep,
        });
      }
    }
  }
  return [...links.values()];
};

/**
 * For each node of a journey's columns, the links of `linkMoves` its sessions took, by their index:
 * every link of every session through the node, before it and after it.
 */
export const nodeLinksOf = (
  { paths, columns, boundary }: JourneyModel,
  linkMoves: readonly LinkMoves[]
): NonNullable<ApplicationJourneyResponse['nodeLinks']> => {
  const first = columns[0]?.offset ?? 0;
  const boundaryId = boundary === 'exit' ? JOURNEY_EXIT_NODE_ID : JOURNEY_ENTRY_NODE_ID;
  const linksOfSession = new Map<string, number[]>();
  linkMoves.forEach(({ moves }, index) =>
    moves.forEach(({ session }) =>
      linksOfSession.set(session, [...(linksOfSession.get(session) ?? []), index])
    )
  );
  const nodes = new Map<string, { column: number; id: string; links: Set<number> }>();
  const add = (column: number, id: string, links: readonly number[]) => {
    const key = JSON.stringify([column, id]);
    const node = nodes.get(key) ?? { column, id, links: new Set<number>() };
    links.forEach((link) => node.links.add(link));
    nodes.set(key, node);
  };
  for (const { session, steps, boundaryOffset, limit } of paths) {
    const links = linksOfSession.get(session) ?? [];
    steps.forEach(({ offset, id }) =>
      add(
        offset - first,
        columns[offset - first]?.shown.has(id) ? id : JOURNEY_OTHER_NODE_ID,
        links
      )
    );
    if (boundaryOffset !== undefined) {
      add(boundaryOffset - first, boundaryId, links);
    }
    if (limit) {
      add(limit.offset - first, JOURNEY_LIMIT_NODE_IDS[limit.kind], links);
    }
  }
  return [...nodes.values()].map(({ column, id, links }) => ({
    column,
    id,
    links: [...links].sort((a, b) => a - b),
  }));
};

const linksOf = (linkMoves: readonly LinkMoves[]): JourneyLinkData[] =>
  linkMoves.map(({ sourceColumn, source, target, moves }) => {
    const wentBack = moves.filter((move) => move.wentBack).length;
    return {
      sourceColumn,
      source,
      targetColumn: sourceColumn + 1,
      target,
      sessions: moves.length,
      ...(wentBack > 0 && { wentBack }),
    };
  });

/**
 * A journey of another time range counted on the nodes of `journey`'s columns: a step a column shows
 * is its node, any other is on the column's node of the other steps, a session that ended (or
 * started) is on its boundary node, and one the journey stops showing on its limit's node.
 */
export const compareJourney = (
  journey: JourneyModel,
  other: JourneyModel
): Pick<JourneyComparisonData, 'columns' | 'links'> => {
  const boundaryId = journey.boundary === 'exit' ? JOURNEY_EXIT_NODE_ID : JOURNEY_ENTRY_NODE_ID;
  return {
    columns: journey.columns.map(({ offset, shown }) => {
      const counts = new Map<string, number>();
      for (const { steps, boundaryOffset, limit } of other.paths) {
        const step = steps.find((candidate) => candidate.offset === offset);
        if (step) {
          increment(counts, shown.has(step.id) ? step.id : JOURNEY_OTHER_NODE_ID);
        } else if (boundaryOffset === offset) {
          increment(counts, boundaryId);
        } else if (limit?.offset === offset) {
          increment(counts, JOURNEY_LIMIT_NODE_IDS[limit.kind]);
        }
      }
      const nodes = [...counts].map(([id, sessions]) => ({ id, sessions }));
      return {
        offset,
        sessions: nodes.reduce((total, { sessions }) => total + sessions, 0),
        nodes,
      };
    }),
    links: linkMovesOf({ ...other, columns: journey.columns, boundary: journey.boundary }).map(
      ({ sourceColumn, source, target, moves }) => ({
        sourceColumn,
        source,
        target,
        sessions: moves.length,
      })
    ),
  };
};

/** The columns and links of a journey, as the chart draws them. */
export const journeyResponseOf = (model: JourneyModel): ApplicationJourneyResponse => {
  const linkMoves = linkMovesOf(model);
  return {
    columns: model.columns.map(({ shown, ...column }) => column),
    links: linksOf(linkMoves),
    sessions: model.paths.length,
    matchingSessions: model.matchingSessions,
    cappedSessions: model.cappedSessions,
    nodeLinks: nodeLinksOf(model, linkMoves),
  };
};

export const buildJourney = (
  rows: readonly JourneySessionRow[],
  options: BuildJourneyOptions
): ApplicationJourneyResponse => journeyResponseOf(modelJourney(rows, options));

/**
 * A session's time on a step: the step, the page it happened on, and when it got there and left
 * it, as far as was read, with when a page load's page started loading (`PathStep`).
 */
export interface StepVisit {
  session: string;
  step: string;
  page?: string;
  at: number;
  until?: number;
  ended?: true;
  loadingSince?: number;
}

export const visitOf = (
  session: string,
  { id, page, at, until, ended, loadingSince }: PathStep
): StepVisit => ({
  session,
  step: id,
  page,
  at,
  until,
  ...(ended ? { ended } : {}),
  ...(loadingSince !== undefined ? { loadingSince } : {}),
});

/**
 * The visits of a node's sessions to its step. For the node of the sessions that ended, their
 * visits to their last step, and `continued` the visits to the same column of the sessions that
 * went on from it; for the node of those that started, their first step, and those that came from
 * another step to it.
 */
export const nodeVisits = (
  model: JourneyModel,
  node: JourneyNodeRef
): { sessions: number; visits: StepVisit[]; continued?: StepVisit[] } => {
  const columnAt = (offset: number) => model.columns.find((column) => column.offset === offset);
  const matching = model.paths.filter((path) => matchesNode(path, node, columnAt));
  const isBoundary = node.id === JOURNEY_EXIT_NODE_ID || node.id === JOURNEY_ENTRY_NODE_ID;
  if (!isBoundary) {
    return {
      sessions: matching.length,
      visits: matching.flatMap(({ session, steps }) =>
        steps.filter(({ offset }) => offset === node.offset).map((step) => visitOf(session, step))
      ),
    };
  }
  // The column next to the boundary: the last step before an exit, or the first after an entry.
  const neighbor = model.boundary === 'exit' ? node.offset - 1 : node.offset + 1;
  const stepAt = (path: SessionPath, offset: number) =>
    path.steps.find((step) => step.offset === offset);
  // Past the journey's last step, the sessions that went on have no step of their own there.
  const wentOn = (path: SessionPath) =>
    stepAt(path, node.offset) !== undefined ||
    (path.limit?.kind === 'continues' && path.limit.offset === node.offset);
  const continued = model.paths.flatMap((path) => {
    const step = stepAt(path, neighbor);
    return step && wentOn(path) ? [visitOf(path.session, step)] : [];
  });
  return {
    sessions: matching.length,
    visits: matching.flatMap((path) => {
      const step = stepAt(path, neighbor);
      return step ? [visitOf(path.session, step)] : [];
    }),
    continued,
  };
};

/** The sessions that went the same way from the anchor, by the steps they went through. */
export interface PathGroup {
  /** In time order, the boundary included when the sessions ended or started within them. */
  nodes: JourneyNodeRef[];
  paths: SessionPath[];
}

/**
 * The sessions grouped by their first `length` steps from the anchor, each by the step itself rather
 * than the node the chart folds it into, so every way is a way someone can follow: forward from the
 * anchor for a journey that starts with it, back from it for one that ends with it. A session that
 * ended (or started) within them has its boundary as its last (or first) node.
 */
export const pathGroups = (model: JourneyModel, length: number): PathGroup[] => {
  const forward = model.boundary === 'exit';
  const isNear = (offset: number) => Math.abs(offset) < length;
  const groups = new Map<string, PathGroup>();
  for (const path of model.paths) {
    const nodes: JourneyNodeRef[] = path.steps
      .filter(({ offset }) => isNear(offset))
      .map(({ offset, id }) => ({ offset, id }));
    if (path.boundaryOffset !== undefined && isNear(path.boundaryOffset)) {
      const boundary = {
        offset: path.boundaryOffset,
        id: forward ? JOURNEY_EXIT_NODE_ID : JOURNEY_ENTRY_NODE_ID,
      };
      if (forward) {
        nodes.push(boundary);
      } else {
        nodes.unshift(boundary);
      }
    }
    const key = JSON.stringify(nodes.map(({ offset, id }) => [offset, id]));
    const group = groups.get(key) ?? { nodes, paths: [] };
    group.paths.push(path);
    groups.set(key, group);
  }
  return [...groups.values()];
};

/** The value at `rank` (0 to 1) of `values`, nearest rank; `null` without values. */
export const percentileOf = (values: readonly number[], rank: number): number | null => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * rank) - 1))];
};
