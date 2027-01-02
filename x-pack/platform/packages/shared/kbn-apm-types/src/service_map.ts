/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { AlertStatus } from '@kbn/rule-data-utils';
import type { Edge, Node, EdgeMarker as ReactFlowEdgeMarker } from '@xyflow/react';
import type {
  AGENT_NAME,
  SERVICE_ENVIRONMENT,
  SERVICE_NAME,
  SPAN_DESTINATION_SERVICE_RESOURCE,
  SPAN_SUBTYPE,
  SPAN_TYPE,
} from './es_fields/apm';
import type { Coordinate } from './coordinate';
import type { SloStatus } from './service_inventory';
import type { ServiceAnomaliesResponse } from './service_anomalies';
import type { ServiceAnomalyStats } from './service_anomaly_stats';
import type { AgentName } from './es_schemas/ui/fields/agent';

export interface ServiceMapTelemetry {
  tracesCount: number;
  nodesCount: number;
}

export type GroupedConnection = { label: string } & (ConnectionNode | ConnectionEdge);

export interface GroupedNode {
  data: {
    id: string;
    'span.type': string;
    'span.subtype'?: string;
    label: string;
    groupedConnections: GroupedConnection[];
  };
}

export interface GroupedEdge {
  data: {
    id: string;
    source: string;
    target: string;
  };
}

export interface GroupResourceNodesResponse extends Pick<ServiceMapTelemetry, 'nodesCount'> {
  elements: Array<GroupedNode | GroupedEdge | ConnectionElement>;
}

export type ConnectionType = Connection | ConnectionLegacy;
export type DestinationType = ExitSpanDestination | ExitSpanDestinationLegacy;

export interface ServiceMapRawResponse {
  spans: ServiceMapSpan[];
  servicesData: ServicesResponse[];
  anomalies: ServiceAnomaliesResponse;
  /**
   * Absent when grouping is off, the map has fewer services than `SERVICE_GROUPING_MIN_SERVICES`
   * or grouping failed.
   */
  serviceGrouping?: ServiceMapGrouping;
}

/** What a service map grouping strategy groups services by. */
export type ServiceGroupingSource =
  | 'savedGroups'
  | 'service.namespace'
  | 'kubernetes.namespace'
  | 'namePrefix'
  | 'calls';

/** A source that groups services sharing one value. */
export type AttributeGroupingSource = Exclude<ServiceGroupingSource, 'savedGroups' | 'calls'>;

/** A saved service group the service matches. */
export interface SavedGroupServiceMapGroup {
  /** The saved group's id, after `savedGroups:`. It survives renames; the name is in `name`. */
  id: `savedGroups:${string}`;
  kind: 'savedGroup';
  name: string;
}

/** Services sharing the value of an attribute. */
export interface AttributeServiceMapGroup {
  /** The attribute, then its value: `service.namespace:checkout`. */
  id: `${AttributeGroupingSource}:${string}`;
  kind: 'attribute';
  attribute: AttributeGroupingSource;
  value: string;
}

/** Services that call each other a lot, named after the busiest of them. */
export interface CallsServiceMapGroup {
  /**
   * The member whose name sorts first, after `calls:`. It stays the same while the members do,
   * whatever their calls. Not stable across requests in general: it changes when that member
   * leaves the group or one whose name sorts earlier joins. Can hold any character a service
   * name can.
   */
  id: `calls:${string}`;
  kind: 'calls';
  /** The member with the most calls made and received, ties broken by name: the group's label. */
  busiestService: string;
}

/** Services called by a large share of the estate, or connected to far more services than most. */
export interface SharedServiceMapGroup {
  id: 'shared';
  kind: 'shared';
}

/** Services with no calls, or in a small piece of the call graph cut off from the rest. */
export interface NotConnectedServiceMapGroup {
  id: 'notConnected';
  kind: 'notConnected';
}

/** Services with no value for the attribute their strategy groups by. */
export interface NoValueServiceMapGroup {
  id: 'noValue';
  kind: 'noValue';
  attribute: AttributeGroupingSource;
}

/** Services no saved service group matches. */
export interface NoSavedGroupServiceMapGroup {
  id: 'noSavedGroup';
  kind: 'noSavedGroup';
}

/**
 * A group of services on the map. Ids are the source and a value, `<source>:<value>`, or `shared`,
 * `notConnected`, `noValue` and `noSavedGroup`, so groups of different kinds never share one, even
 * within a strategy.
 */
export type ServiceMapGroup =
  | SavedGroupServiceMapGroup
  | AttributeServiceMapGroup
  | CallsServiceMapGroup
  | SharedServiceMapGroup
  | NotConnectedServiceMapGroup
  | NoValueServiceMapGroup
  | NoSavedGroupServiceMapGroup;

/** A strategy's groups, before whether they read well is judged. */
export interface ServiceGroupingPartition {
  source: ServiceGroupingSource;
  /** This strategy's own groups. The same id can hold different services in another strategy. */
  groups: ServiceMapGroup[];
  /** `assignment[i]` is the index in `groups` of `services[i]`. */
  assignment: number[];
}

/**
 * How a strategy's groups measured in each category when scored.
 */
export interface ServiceGroupingMetrics {
  /** Share of the map's services in a group that isn't a catch-all. */
  coverage: number;
  /**
   * Share of the calls covered services make, by weight, that stay inside their group.
   */
  locality: number;
  /** How much more of those calls stays inside groups than chance gives: Newman modularity. */
  modularity: number;
  /**
   * How evenly covered services spread over the groups: 1 when the groups are all the same size,
   * 0 with a single group.
   */
  balance: number;
  /** Groups that aren't catch-alls. */
  groupCount: number;
  /** The largest group's share of the map's services, catch-alls aside. */
  largestGroupShare: number;
  /** Share of the covered services alone in their group. */
  singletonShare: number;
}

/** One way of grouping the map's services. */
export interface ServiceGroupingStrategy extends ServiceGroupingPartition {
  /** Whether this grouping passed the readability checks. */
  passes: boolean;
  /** How well the groups read, higher is better. Only comparable between strategies of one map. */
  score: number;
  /** What the score and the readability checks were worked out from. */
  metrics: ServiceGroupingMetrics;
}

/** Every grouping the map can show, and the one shown automatically. */
export interface ServiceMapGrouping {
  /** Every service on the map, sorted. */
  services: string[];
  /**
   * The strategy shown automatically. Always one of `strategies`
   */
  automatic: ServiceGroupingSource;
  strategies: ServiceGroupingStrategy[];
}

export type ServiceMapResponse = Pick<ServiceMapTelemetry, 'tracesCount'> & ServiceMapRawResponse;

/** Stats of a service's main transaction type. */
export interface ServiceMapServiceStats {
  transactionType: string;
  throughput: number;
  /** `null` when none of the main type's transactions has a known outcome */
  failedTransactionRate: number | null;
  /** In microseconds */
  latency: number | null;
  requestCount: number;
}

export interface ServicesResponse {
  [SERVICE_NAME]: string;
  [AGENT_NAME]: string;
  [SERVICE_ENVIRONMENT]: string | null;
  /** Only set when service map grouping is enabled and the service has transactions */
  stats?: ServiceMapServiceStats;
}

export interface ServiceConnectionNode extends ServicesResponse {
  id: string;
  serviceAnomalyStats?: ServiceAnomalyStats;
  label?: string;
}

export interface ExternalConnectionNode {
  id: string;
  [SPAN_DESTINATION_SERVICE_RESOURCE]: string;
  [SPAN_TYPE]: string;
  [SPAN_SUBTYPE]: string;
  label?: string;
}

export type ConnectionNode = ServiceConnectionNode | ExternalConnectionNode;
export type ConnectionNodeLegacy =
  | Omit<ServiceConnectionNode, 'id'>
  | Omit<ExternalConnectionNode, 'id'>;

/**
 * One member connection a closed service-group edge stands for, captured before the members
 * are remapped onto the group. The row's flyout is built from this, so `source` is the member
 * and not the group id.
 */
export type ServiceGroupConnection = Pick<
  ServiceMapEdgeData,
  'sourceData' | 'targetData' | 'resources' | 'isGrouped' | 'groupedConnections'
> & {
  source: string;
  target: string;
  sourceLabel: string;
  targetLabel: string;
};

/** The other direction of a bidirectional edge, kept so the flyout can show it. */
export type ServiceMapEdgeDirection = Pick<
  ConnectionEdge,
  'sourceLabel' | 'targetLabel' | 'sourceData' | 'targetData' | 'resources'
> & {
  /** Member pairs in this direction of a closed service-group edge. Absent for a no-metrics direction. */
  serviceGroupConnections?: ServiceGroupConnection[];
};

export interface ConnectionEdge {
  id: string;
  source: ConnectionNode['id'];
  target: ConnectionNode['id'];
  label?: string;
  bidirectional?: boolean;
  isInverseEdge?: boolean;
  resources?: string[];
  sourceData?: ConnectionNode;
  targetData?: ConnectionNode;
  sourceLabel?: string;
  targetLabel?: string;
  /** Set on the edge that stays when the opposite edge is dropped. */
  reverse?: ServiceMapEdgeDirection;
}

export type NodeItem = {
  id: string;
} & ConnectionNode;

export interface ConnectionElement {
  data: ConnectionNode | ConnectionEdge;
}

export interface Connection {
  source: ConnectionNode;
  destination: ConnectionNode;
}

export interface ConnectionLegacy {
  source: ConnectionNodeLegacy;
  destination: ConnectionNodeLegacy;
}

export interface NodeStats {
  transactionStats?: {
    latency?: {
      value: number | null;
      timeseries?: Coordinate[];
    };
    throughput?: {
      value: number | null;
      timeseries?: Coordinate[];
    };
  };
  failedTransactionsRate?: {
    value: number | null;
    timeseries?: Coordinate[];
  };
  cpuUsage?: {
    value?: number | null;
    timeseries?: Coordinate[];
  };
  memoryUsage?: {
    value?: number | null;
    timeseries?: Coordinate[];
  };
}

export interface ExitSpanDestination {
  from: ExternalConnectionNode;
  to: ServiceConnectionNode;
}

export interface ExitSpanDestinationLegacy {
  from: Omit<ExternalConnectionNode, 'id'>;
  to: Omit<ServiceConnectionNode, 'id'>;
}

export interface ServiceMapService {
  serviceName: string;
  agentName: AgentName;
  serviceEnvironment?: string;
  serviceNodeName?: string;
}

export interface ServiceMapExitSpan extends ServiceMapService {
  spanId: string;
  spanType: string;
  spanSubtype: string;
  spanDestinationServiceResource: string;
}

export type ServiceMapSpan = ServiceMapExitSpan & {
  destinationService?: ServiceMapService;
};

interface BaseNodeData extends Record<string, unknown> {
  id: string;
  label: string;
}

export interface ServiceNodeData extends BaseNodeData {
  isService: true;
  contextHighlight?: boolean;
  agentName?: AgentName;
  serviceAnomalyStats?: ServiceAnomalyStats;
  alertsCount?: number;
  alertsByStatus?: Partial<Record<AlertStatus, number>>;
  sloStatus?: SloStatus | 'noSLOs';
  sloCount?: number;
  /**
   * Set when the service's throughput is far below the map's median (idle). The map draws it
   * faded so busy and failing services stand out.
   */
  isIdle?: boolean;
  /** Only set when service map grouping is enabled and the service has transactions */
  stats?: ServiceMapServiceStats;
}

export interface DependencyNodeData extends BaseNodeData {
  isService: false;
  spanType?: string;
  spanSubtype?: string;
  [SPAN_TYPE]?: string;
  [SPAN_SUBTYPE]?: string;
}

export interface GroupedConnectionInfo {
  id: string;
  label: string;
  spanType?: string;
  spanSubtype?: string;
  [SPAN_TYPE]?: string;
  [SPAN_SUBTYPE]?: string;
  [SPAN_DESTINATION_SERVICE_RESOURCE]?: string;
}

export interface GroupInfo {
  id: string;
  sources: string[];
  targets: string[];
}

export interface GroupedNodeData extends BaseNodeData {
  isService: false;
  isGrouped: true;
  spanType?: string;
  spanSubtype?: string;
  groupedConnections: GroupedConnectionInfo[];
  count: number;
}

/**
 * A closed service group (2+ services drawn as one node). Distinct from resource
 * `GroupedNodeData` (`isGrouped`).
 */
export interface ServiceGroupNodeData extends BaseNodeData {
  isService: false;
  isServiceGroup: true;
  groupKind: ServiceMapGroup['kind'];
  /**
   * The strategy the group comes from. Group ids only name one group within a strategy: the
   * `noValue` catch-all, for one, is in every attribute strategy.
   */
  groupingSource: ServiceGroupingSource;
  memberServiceIds: string[];
  memberCount: number;
  /** True when a selected / highlighted service is a member of this closed group */
  contextHighlight?: boolean;
  serviceAnomalyStats?: ServiceAnomalyStats;
  alertsCount?: number;
  alertsByStatus?: Partial<Record<AlertStatus, number>>;
  sloStatus?: SloStatus | 'noSLOs';
  sloCount?: number;
  /** Rolled up from members when service map grouping / numbers-on-nodes are on */
  stats?: ServiceMapServiceStats;
}

/**
 * An open service group: the box drawn around its member services. The members are ordinary
 * service nodes whose `parentId` is this node's id. Distinct from the closed `ServiceGroupNodeData`
 * so filters and badges never read the box as a service.
 */
export interface ServiceGroupBoxNodeData extends BaseNodeData {
  isService: false;
  isServiceGroupBox: true;
  groupKind: ServiceMapGroup['kind'];
  /** The strategy the group comes from, as in `ServiceGroupNodeData`. */
  groupingSource: ServiceGroupingSource;
  memberServiceIds: string[];
  memberCount: number;
}

export type ServiceMapNodeData =
  | ServiceNodeData
  | DependencyNodeData
  | GroupedNodeData
  | ServiceGroupNodeData
  | ServiceGroupBoxNodeData;

export type ServiceMapNode = Node<ServiceMapNodeData>;

export interface EdgeMarker extends ReactFlowEdgeMarker {
  width: number;
  height: number;
  color: string;
}

export interface ServiceMapEdgeData extends Record<string, unknown> {
  isBidirectional: boolean;
  isGrouped?: boolean;
  /** Both ends are services of the same open group, so the call stays inside its box. */
  isIntraGroup?: boolean;
  /** Set on a call inside an open group while it is highlighted: it is of the selected node, or it is the selected call. */
  isHighlighted?: boolean;
  sourceData?: ConnectionNode;
  targetData?: ConnectionNode;
  sourceLabel?: string;
  targetLabel?: string;
  resources?: string[];
  /** The other direction, present when `isBidirectional` and that direction was kept. */
  reverse?: ServiceMapEdgeDirection;
  /** Member pairs in the drawn direction of a closed service-group edge. */
  serviceGroupConnections?: ServiceGroupConnection[];
  /** The resources behind a grouped edge (edge to a "N resources" node). */
  groupedConnections?: GroupedConnectionInfo[];
}

export interface ServiceMapEdge extends Edge<ServiceMapEdgeData> {
  type: 'default';
  style: {
    stroke: string;
    strokeWidth: number;
  };
  markerEnd: EdgeMarker;
  markerStart?: EdgeMarker;
}

export interface GroupResourceNodesResult {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
  nodesCount: number;
}

export interface ReactFlowServiceMapResponse {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
  nodesCount: number;
  tracesCount: number;
  /** Passthrough from the raw map response when grouping produced a result */
  serviceGrouping?: ServiceMapGrouping;
}
