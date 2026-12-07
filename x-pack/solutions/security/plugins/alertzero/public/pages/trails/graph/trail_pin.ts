/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Trail,
  TrailAlertRef,
  TrailEdge,
  TrailEdgeKind,
  TrailNode,
} from '@kbn/alertzero-common';
import { isGroupNode } from '../trail_shared';
import type { GroupNode } from '../trail_shared';
import { foldConnectors } from './trail_focus_path';

/** The nodes and edges of the pinned alert's path through a split trail. */
export interface TrailPath {
  nodeIds: ReadonlySet<string>;
  edgeIds: ReadonlySet<string>;
}

type ConnectorNode = Extract<TrailNode, { type: 'connector' }>;
type TrailLink = ReturnType<typeof foldConnectors>[number];

/** A node of the split trail as an end of a link: its id and the alerts it lists, when it lists any. */
interface Piece {
  id: string;
  alertIds?: ReadonlySet<string>;
}

interface SplitGroup {
  pin: GroupNode;
  rest: GroupNode;
}

const PIN_SUFFIX = '#pin';

/** The id of the group node a node id stands for: the pinned piece of a split group (`<id>#pin`) has its group's id. */
export const getGroupBaseId = (nodeId: string): string =>
  nodeId.endsWith(PIN_SUFFIX) ? nodeId.slice(0, -PIN_SUFFIX.length) : nodeId;

const isAlertRef = (value: unknown): value is TrailAlertRef =>
  typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string';

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

// Reads the alert list defensively: a group the server shaped differently lists no alerts.
const readAlerts = (node: TrailNode): TrailAlertRef[] | undefined => {
  if (!isGroupNode(node)) return undefined;
  const alerts: unknown = node.details?.alerts;
  return Array.isArray(alerts) ? alerts.filter(isAlertRef) : undefined;
};

/** The group node with its alerts and count replaced and its confidence range recomputed from those alerts. */
const rebuildGroup = (
  node: GroupNode,
  id: string,
  alerts: TrailAlertRef[],
  alertCount: number
): GroupNode => {
  const confidences = alerts.flatMap(({ confidence }) =>
    isFiniteNumber(confidence) ? [confidence] : []
  );
  const range =
    confidences.length > 0
      ? { min: Math.min(...confidences), max: Math.max(...confidences) }
      : undefined;

  if (node.type === 'classification') {
    const details = { ...node.details, alertCount, alerts };
    delete details.confidenceMin;
    delete details.confidenceMax;
    if (range) {
      details.confidenceMin = range.min;
      details.confidenceMax = range.max;
    }
    return { ...node, id, details };
  }

  const details = { ...node.details, alertCount, alerts };
  delete details.confidenceMin;
  if (range) details.confidenceMin = range.min;
  return { ...node, id, details };
};

/** The pinned piece and the rest of a group node that lists the pinned alert and others; otherwise undefined. */
const splitGroup = (node: GroupNode, pinnedAlertId: string): SplitGroup | undefined => {
  const alerts = readAlerts(node);
  if (alerts === undefined) return undefined;
  const pinned = alerts.find(({ id }) => id === pinnedAlertId);
  const others = alerts.filter(({ id }) => id !== pinnedAlertId);
  if (pinned === undefined || others.length === 0) return undefined;

  const { alertCount } = node.details;
  return {
    pin: rebuildGroup(node, `${node.id}${PIN_SUFFIX}`, [pinned], 1),
    rest: rebuildGroup(
      node,
      node.id,
      others,
      isFiniteNumber(alertCount) ? alertCount - 1 : others.length
    ),
  };
};

const toPiece = (node: TrailNode): Piece => {
  const alerts = readAlerts(node);
  return alerts === undefined
    ? { id: node.id }
    : { id: node.id, alertIds: new Set(alerts.map(({ id }) => id)) };
};

// Two group nodes are joined only where they share an alert; a node that is not a group joins every piece.
const sharesAlert = (source: Piece, target: Piece): boolean => {
  const { alertIds: sourceIds } = source;
  const { alertIds: targetIds } = target;
  if (sourceIds === undefined || targetIds === undefined) return true;
  return [...sourceIds].some((id) => targetIds.has(id));
};

/**
 * Takes the pinned alert out of the `classification` and `triage_decision` nodes that list it with
 * other alerts: each becomes the pinned piece (`<id>#pin`, placed first) and the rest (the original
 * id), and the links of a split node are drawn again between the pieces that share an alert. The
 * trail itself is returned when nothing splits.
 */
export const splitPinnedAlert = (trail: Trail, pinnedAlertId: string | undefined): Trail => {
  if (pinnedAlertId === undefined) return trail;

  const splits = new Map<string, SplitGroup>();
  trail.nodes.forEach((node) => {
    if (!isGroupNode(node)) return;
    const split = splitGroup(node, pinnedAlertId);
    if (split) splits.set(node.id, split);
  });
  if (splits.size === 0) return trail;

  const nodesById = new Map(trail.nodes.map((node) => [node.id, node]));
  const connectorIds = new Set(
    trail.nodes.filter(({ type }) => type === 'connector').map(({ id }) => id)
  );

  const piecesOf = (id: string): Piece[] => {
    const split = splits.get(id);
    if (split) return [toPiece(split.pin), toPiece(split.rest)];
    const node = nodesById.get(id);
    return [node ? toPiece(node) : { id }];
  };

  // Every piece of one end with every piece of the other whose alerts intersect. A link that no listed
  // alert supports (a capped list) stays on the rest of the split node, as it was.
  const pairsOf = (sourceId: string, targetId: string): Array<[Piece, Piece]> => {
    const sources = piecesOf(sourceId);
    const targets = piecesOf(targetId);
    const pairs = sources.flatMap((source) =>
      targets
        .filter((target) => sharesAlert(source, target))
        .map((target): [Piece, Piece] => [source, target])
    );
    return pairs.length > 0 ? pairs : [[sources[sources.length - 1], targets[targets.length - 1]]];
  };

  const touchesSplit = ({ source, target }: { source: string; target: string }): boolean =>
    splits.has(source) || splits.has(target);

  // The connector links that touch a split node, by connector: they are drawn again per pair of pieces.
  const linksByConnector = new Map<string, TrailLink[]>();
  foldConnectors(trail).forEach((link) => {
    const { connectorId } = link;
    if (connectorId === undefined || !touchesSplit(link)) return;
    linksByConnector.set(connectorId, [...(linksByConnector.get(connectorId) ?? []), link]);
  });

  const regeneratedNodes = new Map<string, ConnectorNode[]>();
  const regeneratedEdges = new Map<string, TrailEdge[]>();
  linksByConnector.forEach((links, connectorId) => {
    const original = nodesById.get(connectorId);
    if (original?.type !== 'connector') return;
    const connectors = new Map<string, ConnectorNode>();
    const edges = new Map<string, TrailEdge>();
    links.forEach(({ source, target, kind, state }) => {
      pairsOf(source, target).forEach(([sourcePiece, targetPiece]) => {
        const id = `connector:${kind}:${sourcePiece.id}:${targetPiece.id}`;
        connectors.set(id, {
          ...original,
          id,
          details: { ...original.details, sourceId: sourcePiece.id, targetId: targetPiece.id },
        });
        [
          { source: sourcePiece.id, target: id },
          { source: id, target: targetPiece.id },
        ].forEach((ends) => {
          const edgeId = `${ends.source}--${kind}--${ends.target}`;
          edges.set(edgeId, { id: edgeId, ...ends, kind, state });
        });
      });
    });
    regeneratedNodes.set(connectorId, [...connectors.values()]);
    regeneratedEdges.set(connectorId, [...edges.values()]);
  });

  const nodes = new Map<string, TrailNode>();
  trail.nodes.forEach((node) => {
    const split = splits.get(node.id);
    const replacements = split
      ? [split.pin, split.rest]
      : (regeneratedNodes.get(node.id) ?? [node]);
    replacements.forEach((replacement) => {
      if (!nodes.has(replacement.id)) nodes.set(replacement.id, replacement);
    });
  });

  // A regenerated link takes the place of the first edge of the link it replaces.
  const emitted = new Set<string>();
  const edges = new Map<string, TrailEdge>();
  const addEdges = (list: TrailEdge[]): void =>
    list.forEach((edge) => {
      if (!edges.has(edge.id)) edges.set(edge.id, edge);
    });
  trail.edges.forEach((edge) => {
    const connectorId = [edge.source, edge.target].find((id) => regeneratedEdges.has(id));
    if (connectorId !== undefined) {
      if (emitted.has(connectorId)) return;
      emitted.add(connectorId);
      addEdges(regeneratedEdges.get(connectorId) ?? []);
      return;
    }
    const isPlain = !connectorIds.has(edge.source) && !connectorIds.has(edge.target);
    if (!isPlain || !touchesSplit(edge)) {
      addEdges([edge]);
      return;
    }
    addEdges(
      pairsOf(edge.source, edge.target).map(([source, target]) => ({
        id: `${source.id}--${edge.kind}--${target.id}`,
        source: source.id,
        target: target.id,
        kind: edge.kind,
        state: edge.state,
      }))
    );
  });

  return { ...trail, nodes: [...nodes.values()], edges: [...edges.values()] };
};

/** Every id reachable from `starts` by following `next`, the starts included. */
const reach = (starts: string[], next: Map<string, string[]>): Set<string> => {
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    const id = queue.shift();
    (id === undefined ? [] : (next.get(id) ?? [])).forEach((neighbour) => {
      if (seen.has(neighbour)) return;
      seen.add(neighbour);
      queue.push(neighbour);
    });
  }
  return seen;
};

const addToList = (map: Map<string, string[]>, key: string, value: string): void => {
  map.set(key, [...(map.get(key) ?? []), value]);
};

/**
 * The path of the pinned alert through a split trail: its pieces, everything upstream of them to the
 * rule, its own chain downstream, the links between those nodes and the evidence note with its edge.
 *
 * Downstream, from each decision of the alert (a pinned piece, or a decision a pinned classification
 * evaluates) the Investigation it was `recorded_in` is always kept, as it is shared. Past it only what
 * belongs to this decision is kept: the proposal whose `rootProposalId` is the decision's `proposalId`,
 * its creator run and its review, and the outcome whose `groupId` is the decision's `groupId`. Only a
 * `proposal_candidate` decision keeps a proposal (a stale tag on a below-floor or not-a-false-positive
 * group would otherwise match a sibling's); a candidate without a `proposalId` keeps no proposal but the
 * server's `proposal:none:<groupId>` placeholder; a decision without a `groupId` keeps every outcome that hangs off a
 * node already kept (the Investigation, the proposal or the review), which may include the outcome of a
 * sibling group of the same Investigation. The rest pieces and what only a sibling group reaches are
 * not on the path. Undefined without a pinned alert or when no node lists it.
 */
export const getPinnedPath = (
  splitTrail: Trail,
  pinnedAlertId: string | undefined
): TrailPath | undefined => {
  if (pinnedAlertId === undefined) return undefined;
  const pinnedIds = splitTrail.nodes
    .filter((node) => readAlerts(node)?.some(({ id }) => id === pinnedAlertId))
    .map(({ id }) => id);
  if (pinnedIds.length === 0) return undefined;

  const links = foldConnectors(splitTrail);
  const spine = links.filter(({ kind }) => kind !== 'context');
  const successors = new Map<string, string[]>();
  const predecessors = new Map<string, string[]>();
  spine.forEach(({ source, target }) => {
    addToList(successors, source, target);
    addToList(predecessors, target, source);
  });

  const nodesById = new Map(splitTrail.nodes.map((node) => [node.id, node]));
  const linkedFrom = (
    ids: string[],
    kind: TrailEdgeKind,
    type: TrailNode['type'],
    direction: 'target' | 'source' = 'target'
  ): string[] =>
    spine.flatMap((link) => {
      const [from, to] =
        direction === 'target' ? [link.source, link.target] : [link.target, link.source];
      return link.kind === kind && ids.includes(from) && nodesById.get(to)?.type === type
        ? [to]
        : [];
    });

  const nodeIds = reach(pinnedIds, predecessors);
  const classificationIds = pinnedIds.filter((id) => nodesById.get(id)?.type === 'classification');
  const decisionIds = [
    ...new Set([
      ...pinnedIds.filter((id) => nodesById.get(id)?.type === 'triage_decision'),
      ...linkedFrom(classificationIds, 'evaluated', 'triage_decision'),
    ]),
  ];
  decisionIds.forEach((id) => nodeIds.add(id));

  decisionIds.forEach((decisionId) => {
    const decision = nodesById.get(decisionId);
    if (decision?.type !== 'triage_decision') return;
    const { proposalId, groupId, outcome: decisionOutcome } = decision.details ?? {};
    // Only a candidate group opens a proposal. The alerts of any other group can still carry the
    // `az:proposal:<id>` tag of an earlier run, which must not pull in the proposal of a sibling group
    // that shares the Investigation: such a decision keeps no proposal at all, not even the placeholder.
    const isCandidate = decisionOutcome === 'proposal_candidate';

    const investigationIds = linkedFrom([decisionId], 'recorded_in', 'investigation');
    // The server draws a placeholder `proposal:none:<groupId>` for a candidate group without a proposal
    // (build_trail.ts, `unavailableProposal(`proposal:none:${group.key}`, ...)`, where `group.key` is
    // the decision's `groupId`); it has no creator run and no review.
    const openedIds = linkedFrom(investigationIds, 'opened', 'proposal');
    const placeholderId = groupId === undefined ? undefined : `proposal:none:${groupId}`;
    const proposalIds = openedIds.filter((id) => {
      if (!isCandidate) return false;
      const proposal = nodesById.get(id);
      if (proposalId === undefined) return id === placeholderId;
      return proposal?.type === 'proposal' && proposal.details?.rootProposalId === proposalId;
    });
    const creationIds = linkedFrom(proposalIds, 'created', 'proposal_creation', 'source');
    const reviewIds = linkedFrom(proposalIds, 'reviewed_by', 'review');
    const outcomeIds = linkedFrom(
      [...investigationIds, ...proposalIds, ...reviewIds],
      'resulted_in',
      'outcome'
    ).filter((id) => {
      const outcome = nodesById.get(id);
      return (
        groupId === undefined ||
        (outcome?.type === 'outcome' && outcome.details?.groupId === groupId)
      );
    });

    [...investigationIds, ...proposalIds, ...creationIds, ...reviewIds, ...outcomeIds].forEach(
      (id) => nodeIds.add(id)
    );
  });
  links.forEach(({ source, target, kind }) => {
    if (kind === 'context' && nodeIds.has(source)) nodeIds.add(target);
  });
  links.forEach(({ source, target, connectorId }) => {
    if (connectorId !== undefined && nodeIds.has(source) && nodeIds.has(target)) {
      nodeIds.add(connectorId);
    }
  });

  const edgeIds = new Set(
    splitTrail.edges
      .filter(({ source, target }) => nodeIds.has(source) && nodeIds.has(target))
      .map(({ id }) => id)
  );
  return { nodeIds, edgeIds };
};

/** The trail restricted to the nodes and edges of the path, in their order. */
export const keepOnlyPath = (splitTrail: Trail, path: TrailPath): Trail => ({
  ...splitTrail,
  nodes: splitTrail.nodes.filter(({ id }) => path.nodeIds.has(id)),
  edges: splitTrail.edges.filter(({ id }) => path.edgeIds.has(id)),
});

/** A group node that holds only the pinned alert, whether the split made it so or it was alone. */
export const isPinnedPiece = (node: TrailNode, pinnedAlertId: string | undefined): boolean => {
  if (pinnedAlertId === undefined) return false;
  const alerts = readAlerts(node);
  return alerts?.length === 1 && alerts[0].id === pinnedAlertId;
};
