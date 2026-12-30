/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  JOURNEY_CONTINUES_NODE_ID,
  JOURNEY_CUT_OFF_NODE_ID,
  JOURNEY_ENTRY_NODE_ID,
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_OTHER_NODE_ID,
  isJourneyLimitNode,
  isSignificantShareChange,
  outstandingJourneySignals,
  revealedJourneySteps,
  type ApplicationJourneyResponse,
  type ApplicationJourneySignalsResponse,
  type JourneyBoundary,
  type JourneyComparison,
  type JourneyDirection,
  type JourneyLimit,
  type JourneyMoveSignals,
  type JourneyNodeData,
  type JourneyNodeRef,
  type JourneySignalKind,
  type JourneyStepDetails,
} from '../../../common/journeys';
import {
  decodeJourneyStep,
  type JourneyStep,
  type JourneyStepType,
} from '../../../common/analysis/step';
import type {
  JourneyColumn,
  JourneyLink,
  JourneyNode,
  JourneyNodeBadge,
  JourneyNodeChange,
} from '../../components/journey_chart/journey_layout';
import type { JourneyKind } from '../../components/journey_chart/journey_colors';

/** What a step is, in words, as a card names its kind. */
export const JOURNEY_STEP_KINDS: Record<JourneyStepType, string> = {
  page: i18n.translate('xpack.digitalExperience.journeys.kind.page', {
    defaultMessage: 'Viewed page',
  }),
  click: i18n.translate('xpack.digitalExperience.journeys.kind.click', {
    defaultMessage: 'Clicked',
  }),
  action: i18n.translate('xpack.digitalExperience.journeys.kind.action', {
    defaultMessage: 'Action',
  }),
};

/** What a clicked element is, in words, by its tag; an element without one of these tags. */
const ELEMENT_WORDS: Record<string, string> = {
  a: i18n.translate('xpack.digitalExperience.journeys.element.link', { defaultMessage: 'link' }),
  button: i18n.translate('xpack.digitalExperience.journeys.element.button', {
    defaultMessage: 'button',
  }),
  input: i18n.translate('xpack.digitalExperience.journeys.element.field', {
    defaultMessage: 'field',
  }),
  textarea: i18n.translate('xpack.digitalExperience.journeys.element.textArea', {
    defaultMessage: 'text area',
  }),
  select: i18n.translate('xpack.digitalExperience.journeys.element.select', {
    defaultMessage: 'list',
  }),
  img: i18n.translate('xpack.digitalExperience.journeys.element.image', {
    defaultMessage: 'image',
  }),
};

const OTHER_ELEMENT = i18n.translate('xpack.digitalExperience.journeys.element.other', {
  defaultMessage: 'element',
});

const clickKind = ({ tagName: tag, page }: JourneyStepDetails): string => {
  const tagName = tag ? (ELEMENT_WORDS[tag] ?? OTHER_ELEMENT) : undefined;
  if (tagName && page) {
    return i18n.translate('xpack.digitalExperience.journeys.kind.clickTagOnPage', {
      defaultMessage: 'Clicked {tag} on {page}',
      values: { tag: tagName, page },
    });
  }
  if (tagName) {
    return i18n.translate('xpack.digitalExperience.journeys.kind.clickTag', {
      defaultMessage: 'Clicked {tag}',
      values: { tag: tagName },
    });
  }
  return page
    ? i18n.translate('xpack.digitalExperience.journeys.kind.clickOnPage', {
        defaultMessage: 'Clicked on {page}',
        values: { page },
      })
    : JOURNEY_STEP_KINDS.click;
};

/**
 * What a step is and its name, in words: a click by its element's `data-otel-action` name when it
 * has one, else its CSS selector, with its element and page; an action by its name, with its page.
 */
export const journeyStepLabels = (
  step: JourneyStep,
  details: JourneyStepDetails = {}
): { kind: string; label: string } => {
  switch (step.type) {
    case 'click':
      return { kind: clickKind(details), label: details.name ?? step.key };
    case 'action':
      return {
        kind: details.page
          ? i18n.translate('xpack.digitalExperience.journeys.kind.actionOnPage', {
              defaultMessage: 'Action on {page}',
              values: { page: details.page },
            })
          : JOURNEY_STEP_KINDS.action,
        label: step.key,
      };
    default:
      return { kind: JOURNEY_STEP_KINDS.page, label: step.key };
  }
};

const OTHER_STEPS_KIND = i18n.translate('xpack.digitalExperience.journeys.kind.other', {
  defaultMessage: 'Other steps',
});

/** What a boundary node is, and what it says, as a card shows them. */
export const JOURNEY_BOUNDARY_LABELS: Record<JourneyBoundary, { kind: string; label: string }> = {
  exit: {
    kind: i18n.translate('xpack.digitalExperience.journeys.kind.exit', { defaultMessage: 'Exit' }),
    label: i18n.translate('xpack.digitalExperience.journeys.exitLabel', {
      defaultMessage: 'Session ended',
    }),
  },
  entry: {
    kind: i18n.translate('xpack.digitalExperience.journeys.kind.entry', {
      defaultMessage: 'Entry',
    }),
    label: i18n.translate('xpack.digitalExperience.journeys.entryLabel', {
      defaultMessage: 'Session started',
    }),
  },
};

const CONTINUES_KIND = i18n.translate('xpack.digitalExperience.journeys.kind.continues', {
  defaultMessage: 'Continues',
});
const CUT_OFF_KIND = i18n.translate('xpack.digitalExperience.journeys.kind.cutOff', {
  defaultMessage: 'Cut off',
});
const STEPS_NOT_SHOWN = i18n.translate('xpack.digitalExperience.journeys.stepsNotShown', {
  defaultMessage: 'Steps not shown',
});
const STEPS_NOT_READ = i18n.translate('xpack.digitalExperience.journeys.stepsNotRead', {
  defaultMessage: 'Steps not read',
});

/**
 * What a node of the sessions a journey's chart stops showing is, what it says, and whether it does
 * anything when clicked: the one of the sessions that went on (or came from earlier steps) reveals
 * more steps, up to the most a journey has.
 */
const limitNodeLabels = (
  limit: JourneyLimit,
  { direction, steps }: { direction: JourneyDirection; steps?: number }
): { kind: string; label: string; isStatic: boolean } => {
  if (limit === 'cutOff') {
    return {
      kind: i18n.translate('xpack.digitalExperience.journeys.cutOffKind', {
        defaultMessage: 'Cut off at {max} events, so the next steps were not read',
        values: { max: JOURNEY_MAX_SESSION_EVENTS },
      }),
      label: STEPS_NOT_READ,
      isStatic: true,
    };
  }
  const forward = direction === 'startsWith';
  const kind = forward
    ? i18n.translate('xpack.digitalExperience.journeys.continuesKind', {
        defaultMessage: 'Went on past the last step',
      })
    : i18n.translate('xpack.digitalExperience.journeys.cameFromEarlierKind', {
        defaultMessage: 'Came from before the first step',
      });
  const revealed = steps === undefined ? undefined : revealedJourneySteps(steps);
  if (steps === undefined || revealed === undefined) {
    return { kind, label: STEPS_NOT_SHOWN, isStatic: true };
  }
  const count = revealed - steps;
  return {
    kind,
    label: forward
      ? i18n.translate('xpack.digitalExperience.journeys.showMoreSteps', {
          defaultMessage: 'Show {count, plural, one {# more step} other {# more steps}}',
          values: { count },
        })
      : i18n.translate('xpack.digitalExperience.journeys.showEarlierSteps', {
          defaultMessage: 'Show {count, plural, one {# earlier step} other {# earlier steps}}',
          values: { count },
        }),
    isStatic: false,
  };
};

/** The title of the column `offset` steps from the anchor. */
export const journeyColumnTitle = (
  offset: number,
  { direction, hasAnchor }: { direction: JourneyDirection; hasAnchor: boolean }
): string => {
  if (offset > 0) {
    return i18n.translate('xpack.digitalExperience.journeys.column.after', {
      defaultMessage: '{count, plural, one {# step after} other {# steps after}}',
      values: { count: offset },
    });
  }
  if (offset < 0) {
    return i18n.translate('xpack.digitalExperience.journeys.column.before', {
      defaultMessage: '{count, plural, one {# step before} other {# steps before}}',
      values: { count: -offset },
    });
  }
  if (direction === 'startsWith') {
    return hasAnchor
      ? i18n.translate('xpack.digitalExperience.journeys.column.start', {
          defaultMessage: 'Start',
        })
      : i18n.translate('xpack.digitalExperience.journeys.column.entry', {
          defaultMessage: 'Entry page',
        });
  }
  return hasAnchor
    ? i18n.translate('xpack.digitalExperience.journeys.column.end', { defaultMessage: 'End' })
    : i18n.translate('xpack.digitalExperience.journeys.column.exit', {
        defaultMessage: 'Exit page',
      });
};

const toNode = (
  { id, step, sessions, otherSteps = 0, boundary, limit, details }: JourneyNodeData,
  options: { direction: JourneyDirection; steps?: number }
): JourneyNode => {
  if (step) {
    return { id, type: step.type, ...journeyStepLabels(step, details), value: sessions };
  }
  if (boundary) {
    return { id, ...JOURNEY_BOUNDARY_LABELS[boundary], value: sessions, boundary };
  }
  if (limit) {
    return { id, ...limitNodeLabels(limit, options), value: sessions, limit };
  }
  return {
    id,
    kind: OTHER_STEPS_KIND,
    label: i18n.translate('xpack.digitalExperience.journeys.otherSteps', {
      defaultMessage: '{count, plural, one {# more step} other {# more steps}}',
      values: { count: otherSteps },
    }),
    value: sessions,
    isOther: true,
  };
};

const SIGNAL_ICONS: Record<JourneySignalKind, string> = {
  jsErrors: 'bug',
  failedRequests: 'globe',
  frustration: 'faceSad',
  poorLcp: 'clock',
};

/** Where on the session a node's signals were read: its step, or the step next to its boundary. */
type SignalPlace = JourneyBoundary | 'step';

const signalTooltip = (
  kind: JourneySignalKind,
  { share, baseline, where }: { share: string; baseline: string; where: SignalPlace }
): string => {
  switch (kind) {
    case 'jsErrors':
      return i18n.translate('xpack.digitalExperience.journeys.signal.jsErrors', {
        defaultMessage:
          '{share} of these sessions hit a JS error {where, select, exit {on their last step} entry {on their first step} other {on this step}}, against {baseline} across the journey.',
        values: { share, where, baseline },
      });
    case 'failedRequests':
      return i18n.translate('xpack.digitalExperience.journeys.signal.failedRequests', {
        defaultMessage:
          '{share} of these sessions hit a failed request {where, select, exit {on their last step} entry {on their first step} other {on this step}}, against {baseline} across the journey.',
        values: { share, where, baseline },
      });
    case 'frustration':
      return i18n.translate('xpack.digitalExperience.journeys.signal.frustration', {
        defaultMessage:
          '{share} of these sessions rage, dead or error clicked {where, select, exit {on their last step} entry {on their first step} other {on this step}}, against {baseline} across the journey.',
        values: { share, where, baseline },
      });
    default:
      return i18n.translate('xpack.digitalExperience.journeys.signal.poorLcp', {
        defaultMessage:
          '{share} of the page loads of these sessions had a poor LCP {where, select, exit {on their last step} entry {on their first step} other {on this step}}, against {baseline} across the journey.',
        values: { share, where, baseline },
      });
  }
};

const nodeKeyOf = (offset: number, id: string) => JSON.stringify([offset, id]);

const placeOf = (id: string): SignalPlace => {
  if (id === JOURNEY_EXIT_NODE_ID) return 'exit';
  if (id === JOURNEY_ENTRY_NODE_ID) return 'entry';
  return 'step';
};

/**
 * The badges of the nodes whose sessions ran into JS errors, failed requests, frustration or poor LCPs far more
 * than the journey's (`outstandingJourneySignals`), by node.
 */
export const journeyNodeBadges = (
  { nodes, baseline }: ApplicationJourneySignalsResponse,
  formatShare: (share: number) => string
): Map<string, JourneyNodeBadge[]> =>
  new Map(
    nodes.map((node) => {
      const where = placeOf(node.id);
      const badges = outstandingJourneySignals(node, baseline).map((kind) => ({
        id: kind,
        iconType: SIGNAL_ICONS[kind],
        label: formatShare(node[kind]),
        tooltip: signalTooltip(kind, {
          share: formatShare(node[kind]),
          baseline: formatShare(baseline[kind]),
          where,
        }),
      }));
      return [nodeKeyOf(node.offset, node.id), badges];
    })
  );

/** A node in words: its kind, as the chart colors it, its name, and what it is. */
export interface JourneyNodeDescription {
  kind: JourneyKind;
  name: string;
  kindLabel: string;
}

/**
 * A node by its id, whether or not a journey's column shows it: a step by its name as its card says
 * it, with `details` of where it happened; a boundary, a limit or the node of the other steps by
 * what it stands for.
 */
export const describeJourneyNode = (
  id: string,
  details?: JourneyStepDetails
): JourneyNodeDescription => {
  if (id === JOURNEY_EXIT_NODE_ID || id === JOURNEY_ENTRY_NODE_ID) {
    const boundary: JourneyBoundary = id === JOURNEY_EXIT_NODE_ID ? 'exit' : 'entry';
    const { kind, label } = JOURNEY_BOUNDARY_LABELS[boundary];
    return { kind: boundary, name: label, kindLabel: kind };
  }
  if (id === JOURNEY_CONTINUES_NODE_ID) {
    return { kind: 'continues', name: STEPS_NOT_SHOWN, kindLabel: CONTINUES_KIND };
  }
  if (id === JOURNEY_CUT_OFF_NODE_ID) {
    return { kind: 'cutOff', name: STEPS_NOT_READ, kindLabel: CUT_OFF_KIND };
  }
  const step = decodeJourneyStep(id);
  if (!step) {
    return {
      kind: 'other',
      name: id === JOURNEY_OTHER_NODE_ID ? OTHER_STEPS_KIND : id,
      kindLabel: OTHER_STEPS_KIND,
    };
  }
  const { kind, label } = journeyStepLabels(step, details);
  return { kind: step.type, name: label, kindLabel: kind };
};

const columnIdOf = (index: number) => `column-${index}`;

/** When the range a journey is compared with is, in words, e.g. `the week before`. */
export const JOURNEY_COMPARISON_LABELS: Record<JourneyComparison, string> = {
  previousPeriod: i18n.translate('xpack.digitalExperience.journeys.compare.previousPeriod', {
    defaultMessage: 'the period before',
  }),
  previousDay: i18n.translate('xpack.digitalExperience.journeys.compare.previousDay', {
    defaultMessage: 'the day before',
  }),
  previousWeek: i18n.translate('xpack.digitalExperience.journeys.compare.previousWeek', {
    defaultMessage: 'the week before',
  }),
};

/** A change in share smaller than this many points says nothing on a card. */
export const JOURNEY_CHANGE_MIN_POINTS = 0.5;

/** A change in share in points, e.g. `▲ 6.4 pp`. */
export const formatShareChange = (points: number): string =>
  i18n.translate('xpack.digitalExperience.journeys.compare.points', {
    defaultMessage: '{arrow} {points, number, ::.0} pp',
    values: { arrow: points > 0 ? '▲' : points < 0 ? '▼' : '=', points: Math.abs(points) },
  });

/**
 * How a node's share of its column changed against the journey it is compared with, `undefined`
 * for a change that could be chance (`isSignificantShareChange`) or too small to say anything. More
 * sessions ending is for the worse; any other change only says that it changed.
 */
export const nodeChangeOf = (
  { id, sessions }: Pick<JourneyNodeData, 'id' | 'sessions'>,
  columnSessions: number,
  before: { sessions: number; columnSessions: number; comparison: JourneyComparison } | undefined,
  formatShare: (share: number) => string
): JourneyNodeChange | undefined => {
  // A change that could be chance says nothing.
  if (
    !before ||
    !isSignificantShareChange(
      { count: sessions, total: columnSessions },
      { count: before.sessions, total: before.columnSessions }
    )
  ) {
    return undefined;
  }
  const share = sessions / columnSessions;
  const beforeShare = before.sessions / before.columnSessions;
  const points = (share - beforeShare) * 100;
  if (Math.abs(points) < JOURNEY_CHANGE_MIN_POINTS) {
    return undefined;
  }
  return {
    label: formatShareChange(points),
    color: id === JOURNEY_EXIT_NODE_ID ? (points > 0 ? 'danger' : 'success') : 'subdued',
    tooltip: i18n.translate('xpack.digitalExperience.journeys.compare.nodeTooltip', {
      defaultMessage:
        '{share} of the column, against {before} ({count, plural, one {# session} other {# sessions}}) {when}',
      values: {
        share: formatShare(share),
        before: formatShare(beforeShare),
        count: before.sessions,
        when: JOURNEY_COMPARISON_LABELS[before.comparison],
      },
    }),
  };
};

const toChartLink = ({
  sourceColumn,
  source,
  targetColumn,
  target,
  sessions,
}: ApplicationJourneyResponse['links'][number]): JourneyLink => ({
  sourceColumn: columnIdOf(sourceColumn),
  source,
  targetColumn: columnIdOf(targetColumn),
  target,
  value: sessions,
});

/**
 * A journey of the route as the chart takes it: its columns with their titles, and its links. With
 * the journey's `steps`, the node of the sessions that went on reveals more of them.
 */
export const toJourneyChart = (
  {
    columns,
    links,
    comparison,
    nodeLinks,
  }: Pick<ApplicationJourneyResponse, 'columns' | 'links' | 'comparison' | 'nodeLinks'>,
  options: { direction: JourneyDirection; hasAnchor: boolean; steps?: number },
  /** By node, see `journeyNodeBadges`. */
  badges?: Map<string, JourneyNodeBadge[]>,
  /** Formats a share for a node's change against the journey it is compared with. */
  formatShare: (share: number) => string = String
): {
  columns: JourneyColumn[];
  links: JourneyLink[];
  /** For each node, the links of the paths through it (`JourneyChartProps['nodePaths']`). */
  nodePaths: Array<{ column: string; node: string; links: JourneyLink[] }>;
} => ({
  columns: columns.map(({ offset, sessions, nodes }, index) => {
    const compared = comparison?.columns[index];
    return {
      id: columnIdOf(index),
      isAnchor: offset === 0,
      title: journeyColumnTitle(offset, options),
      value: sessions,
      nodes: nodes.map((node) => {
        const nodeBadges = badges?.get(nodeKeyOf(offset, node.id));
        const change =
          comparison && compared
            ? nodeChangeOf(
                node,
                sessions,
                {
                  sessions: compared.nodes.find(({ id }) => id === node.id)?.sessions ?? 0,
                  columnSessions: compared.sessions,
                  comparison: comparison.comparison,
                },
                formatShare
              )
            : undefined;
        return {
          ...toNode(node, options),
          ...(nodeBadges?.length ? { badges: nodeBadges } : {}),
          ...(change ? { change } : {}),
        };
      }),
    };
  }),
  links: links.map(toChartLink),
  nodePaths: (nodeLinks ?? []).map(({ column, id, links: indices }) => ({
    column: columnIdOf(column),
    node: id,
    links: indices.flatMap((index) => (links[index] ? [toChartLink(links[index])] : [])),
  })),
});

/** A node next to another in a journey's chart, and the sessions that went between them. */
export interface JourneyNeighbor {
  node: JourneyNodeRef;
  sessions: number;
}

/**
 * The nodes sessions came to a node from, in the column before it, and went on to, in the column
 * after it, the most sessions first, as the chart's links draw them.
 */
export const journeyNeighbors = (
  { columns, links }: Pick<ApplicationJourneyResponse, 'columns' | 'links'>,
  { offset, id }: JourneyNodeRef
): { before: JourneyNeighbor[]; after: JourneyNeighbor[] } => {
  const index = columns.findIndex((column) => column.offset === offset);
  const bySessions = (a: JourneyNeighbor, b: JourneyNeighbor) => b.sessions - a.sessions;
  const neighborAt = (column: number, nodeId: string, sessions: number): JourneyNeighbor[] =>
    columns[column] ? [{ node: { offset: columns[column].offset, id: nodeId }, sessions }] : [];
  return {
    before: links
      .filter(({ targetColumn, target }) => targetColumn === index && target === id)
      .flatMap(({ sourceColumn, source, sessions }) => neighborAt(sourceColumn, source, sessions))
      .sort(bySessions),
    after: links
      .filter(({ sourceColumn, source }) => sourceColumn === index && source === id)
      .flatMap(({ targetColumn, target, sessions }) => neighborAt(targetColumn, target, sessions))
      .sort(bySessions),
  };
};

/** A move between two nodes of a journey's chart, in time order, as one of its links draws it. */
export interface JourneyMove {
  source: JourneyNodeRef;
  target: JourneyNodeRef;
  sessions: number;
  /** The sessions of the node nearer the anchor, of which `sessions` made the move. */
  stepSessions: number;
  /** `sessions` of `stepSessions`. */
  share: number;
  /** Those of `sessions` that went back to the step they were on before the source. */
  wentBack: number;
  /**
   * In the journey it is compared with, when it is: its sessions and share, unset when the node
   * nearer the anchor had no sessions then, and the change of the share in points, unset too when
   * it could be chance (`isSignificantShareChange`).
   */
  before?: { sessions: number; share: number };
  shareChange?: number;
  /**
   * From the journey's signals (`JourneyMoveSignals`): unset while they load or when they failed,
   * `null` when they have none for the move.
   */
  medianMs?: number | null;
  p75Ms?: number | null;
  jsErrors?: number | null;
  frustration?: number | null;
}

const moveKey = ({ source, target }: Pick<JourneyMove, 'source' | 'target'>): string =>
  JSON.stringify([source.offset, source.id, target.offset, target.id]);

/**
 * Every move of a journey, as its chart's links draw them: the nearest to the anchor first, the
 * busiest first of those. Its node nearer the anchor is the one sessions went on from in a
 * journey that starts with it, the one they got to in one that ends with it. Each has its signals
 * from `signals`, when given. A link to (or from) the sessions the chart stops showing is no move,
 * as its other end is no step.
 */
export const journeyMoves = (
  {
    columns,
    links,
    comparison,
  }: Pick<ApplicationJourneyResponse, 'columns' | 'links' | 'comparison'>,
  direction: JourneyDirection,
  signals?: readonly JourneyMoveSignals[]
): JourneyMove[] => {
  // The sessions of a link, and of a node, in the journey compared with.
  const linkBefore = (sourceColumn: number, source: string, target: string) =>
    comparison?.links.find(
      (link) =>
        link.sourceColumn === sourceColumn && link.source === source && link.target === target
    )?.sessions ?? 0;
  const nodeBefore = (column: number, id: string) =>
    comparison?.columns[column]?.nodes.find((node) => node.id === id)?.sessions ?? 0;
  const forward = direction === 'startsWith';
  const signalsOf = new Map((signals ?? []).map((move) => [moveKey(move), move]));
  const sessionsAt = (column: number, id: string): number =>
    columns[column]?.nodes.find((node) => node.id === id)?.sessions ?? 0;
  const nearOf = ({ source, target }: JourneyMove): JourneyNodeRef => (forward ? source : target);
  return links
    .flatMap(
      ({ sourceColumn, source, targetColumn, target, sessions, wentBack }): JourneyMove[] => {
        if (
          !columns[sourceColumn] ||
          !columns[targetColumn] ||
          isJourneyLimitNode(source) ||
          isJourneyLimitNode(target)
        ) {
          return [];
        }
        const stepSessions = forward
          ? sessionsAt(sourceColumn, source)
          : sessionsAt(targetColumn, target);
        const move: JourneyMove = {
          source: { offset: columns[sourceColumn].offset, id: source },
          target: { offset: columns[targetColumn].offset, id: target },
          sessions,
          stepSessions,
          share: stepSessions > 0 ? sessions / stepSessions : 0,
          wentBack: wentBack ?? 0,
        };
        const stepBefore = forward
          ? nodeBefore(sourceColumn, source)
          : nodeBefore(targetColumn, target);
        if (comparison && stepBefore > 0) {
          const sessionsBefore = linkBefore(sourceColumn, source, target);
          move.before = { sessions: sessionsBefore, share: sessionsBefore / stepBefore };
          // Only a change unlikely to be chance has one.
          if (
            isSignificantShareChange(
              { count: sessions, total: stepSessions },
              { count: sessionsBefore, total: stepBefore }
            )
          ) {
            move.shareChange = (move.share - move.before.share) * 100;
          }
        }
        if (!signals) {
          return [move];
        }
        // A move the signals do not have, e.g. of another journey's while one loads, has none.
        const moveSignals = signalsOf.get(moveKey(move));
        return [
          {
            ...move,
            medianMs: moveSignals?.medianMs ?? null,
            p75Ms: moveSignals?.p75Ms ?? null,
            jsErrors: moveSignals?.jsErrors ?? null,
            frustration: moveSignals?.frustration ?? null,
          },
        ];
      }
    )
    .sort(
      (a, b) => Math.abs(nearOf(a).offset) - Math.abs(nearOf(b).offset) || b.sessions - a.sessions
    );
};

/** Whether sessions ended or started with a move: it went to an exit, or came from an entry. */
export const isBoundaryMove = ({ source, target }: JourneyMove): boolean =>
  target.id === JOURNEY_EXIT_NODE_ID || source.id === JOURNEY_ENTRY_NODE_ID;

/**
 * The links of a journey's chart (`toJourneyChart`) that draw a path of nodes in time order, by
 * their columns' ids: a step its column does not show is on the card of the other steps.
 */
export const journeyChartLinksOf = (
  { columns }: Pick<ApplicationJourneyResponse, 'columns'>,
  nodes: readonly JourneyNodeRef[]
): Array<Pick<JourneyLink, 'sourceColumn' | 'source' | 'targetColumn' | 'target'>> => {
  const cardOf = ({ offset, id }: JourneyNodeRef) => {
    const index = columns.findIndex((column) => column.offset === offset);
    const shown = columns[index]?.nodes.some((node) => node.id === id);
    return { column: columnIdOf(index), id: shown ? id : JOURNEY_OTHER_NODE_ID };
  };
  return nodes.slice(1).map((node, index) => {
    const source = cardOf(nodes[index]);
    const target = cardOf(node);
    return {
      sourceColumn: source.column,
      source: source.id,
      targetColumn: target.column,
      target: target.id,
    };
  });
};
