/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useStore,
  type Edge,
  type Node,
  type NodeChange,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { css } from '@emotion/react';
import { EntityCardNode } from '@kbn/cloud-security-posture-graph/src/components/node/entity_card_node';
import { RelationshipNode } from '@kbn/cloud-security-posture-graph/src/components/node/relationship_node/relationship_node';
import { NODE_LABEL_WIDTH } from '@kbn/cloud-security-posture-graph/src/components/node/styles';
import { DefaultEdge } from '@kbn/cloud-security-posture-graph/src/components/edge/default_edge';
import { SvgDefsMarker } from '@kbn/cloud-security-posture-graph/src/components/edge/markers';
import { Controls } from '@kbn/cloud-security-posture-graph/src/components/controls/controls';
import { Minimap } from '@kbn/cloud-security-posture-graph/src/components/minimap/minimap';
import { GlobalGraphStyles } from '@kbn/cloud-security-posture-graph/src/components/graph/styles';
import {
  DEFAULT_GRAPH_DISPLAY_OPTIONS,
  GraphDisplayOptionsContext,
  type GraphDisplayOptions,
} from '@kbn/cloud-security-posture-graph/src/components/graph/graph_display_options_context';
import {
  GRAPH_ENTITY_NODE_BUTTON_ID,
  GRAPH_ENTITY_NODE_ID,
  GRAPH_ENTITY_NODE_LAYERS_PANEL_ID,
} from '@kbn/cloud-security-posture-graph/src/components/test_ids';
import { EntityIconByType } from '../../components/entity_store/entity_icon_by_type';
import type { EntityType } from '../../../../common/entity_analytics/types';
import type { SpotlightConnection, SpotlightEntity } from './landscape_data';
import {
  ALERT_ROWS,
  AlertsNode,
  CARD_WIDTH,
  ColumnLabelNode,
  HERO_WIDTH,
  HeroNode,
  type AlertsNodeData,
  type HeroNodeData,
} from './spotlight_nodes';
import { QueueStepper } from './queue_stepper';
import { EntitySearch } from './entity_search';

export const SPOTLIGHT_NODE_TYPES: NodeTypes = {
  entity: EntityCardNode,
  relationship: RelationshipNode,
  hero: HeroNode,
  alerts: AlertsNode,
  columnLabel: ColumnLabelNode,
};
const edgeTypes = { default: DefaultEdge };

/** Compact cards: only the entity card header, like the prototype's mini cards. */
const DISPLAY_OPTIONS = {
  ...DEFAULT_GRAPH_DISPLAY_OPTIONS,
  highlightOrigin: false,
  entity: {
    subType: false,
    assetCriticality: false,
    dataSource: false,
    ipAddress: false,
    geolocation: false,
  },
};

export const SOURCE_LABEL: Record<string, string> = {
  AD: 'Active Directory',
  'Entra ID': 'Microsoft Entra ID',
  Okta: 'Okta',
  Workday: 'Workday',
  Endpoint: 'Elastic Defend',
  CrowdStrike: 'CrowdStrike',
  Network: 'Network',
};
export const SOURCE_ICON: Record<string, string> = {
  AD: 'logoWindows',
  'Entra ID': 'logoAzure',
  Endpoint: 'logoSecurity',
  Network: 'globe',
  Okta: 'key',
  Workday: 'users',
  CrowdStrike: 'shield',
};
export const TYPE_LABEL: Record<string, string> = { user: 'User', host: 'Host', service: 'Service' };

export const CARD_H = 60;
export const RECORD_GAP = 16;
export const ITEM_GAP = 24;
export const LABEL_OFFSET = 28;
const HERO_X = CARD_WIDTH + 96;
const PILL_X = HERO_X + HERO_WIDTH + 48;
const RIGHT_X = PILL_X + NODE_LABEL_WIDTH + 48;
const FIT = { padding: 0.08, duration: 300 };

export const edgeData = (sourceKind: string, targetKind: string) => ({
  color: 'subdued',
  type: 'solid',
  sourceKind,
  targetKind,
});

export interface SpotlightCanvasProps {
  entity: SpotlightEntity;
  hero: Omit<HeroNodeData, 'entity'>;
  connections: SpotlightConnection[];
  alerts?: Omit<AlertsNodeData, 'groups'> & { groups: AlertsNodeData['groups'] };
  queue: SpotlightEntity[];
  reviewed: Set<string>;
  entities: SpotlightEntity[];
  allEntitiesLink: { href: string; onClick: (event: React.MouseEvent) => void };
  onSelect: (entity: SpotlightEntity) => void;
  onShowDetails: (entity: SpotlightEntity) => void;
  /** The sets of entities the queue can be: the riskiest ones, then the Needs attention signals. */
  sets?: SpotlightEntitySet[];
  /** The set the queue is now. */
  activeSetId?: string;
  onSelectSet?: (id: string) => void;
}

export interface SpotlightEntitySet {
  id: string;
  label: string;
  /** By risk, riskiest first. Absent when the set has no count (see `unavailable`). */
  entities?: SpotlightEntity[];
  isLoading?: boolean;
  /** Why the set has no count. */
  unavailable?: string;
}

/** Where the nodes go and what joins them. `sizes` are the measured heights of the custom cards. */
export type UseSpotlightLayout = (
  props: SpotlightCanvasProps,
  sizes: Record<string, number>
) => { nodes: Node[]; edges: Edge[] };

/** What a later prototype version can swap in the canvas. */
export interface SpotlightCanvasOptions {
  useLayout?: UseSpotlightLayout;
  nodeTypes?: NodeTypes;
  /** Replaces the minimap; it gets the canvas nodes. */
  Minimap?: React.ComponentType<{ nodes: Node[] }>;
  /** The colour of the canvas behind the nodes. */
  backgroundColor?: string;
  /** Which metadata the Graph's cards show (its Layers); only their headers by default. */
  displayOptions?: GraphDisplayOptions;
  /** Replaces the entity search in the top right corner of the canvas. */
  topRight?: React.ReactNode;
  /** Shown before the queue stepper at the bottom of the canvas, or alone when the stepper is on top. */
  bottomCenter?: React.ReactNode;
  /** Put the queue stepper at the top of the canvas instead of its bottom. */
  stepperOnTop?: boolean;
  /** Shown in the left part of the queue stepper. */
  stepperLeading?: React.ReactNode;
  /** Shown in the right part of the queue stepper, a divider before each. */
  stepperTrailing?: React.ReactNode[];
  /** Report the heights of the entity cards to the layout too, for cards that grow with metadata. */
  measureEntityNodes?: boolean;
}

const ENTITY_NODE_ID = /^(entity|record):/;

/** The custom cards whose height the layout needs. */
const MEASURED_NODES = ['hero', 'alerts', 'attacks'];

const useDefaultLayout: UseSpotlightLayout = (
  {
    entity,
    hero,
    connections,
    alerts,
    onSelect,
    onShowDetails,
  },
  sizes
) =>
  useMemo(() => {
    const heroH = sizes.hero ?? 620;
    const nodes: Node[] = [];
    const edges: Edge[] = [];

    nodes.push({ id: 'hero', type: 'hero', position: { x: HERO_X, y: 0 }, data: { ...hero, entity } });

    const leftH = entity.records.length * (CARD_H + RECORD_GAP) - RECORD_GAP;
    const leftY = Math.round(heroH / 2 - leftH / 2);
    nodes.push({
      id: 'label:left',
      type: 'columnLabel',
      position: { x: 0, y: leftY - LABEL_OFFSET },
      data: { label: 'Resolved from' },
      selectable: false,
    });
    entity.records.forEach((record, i) => {
      const id = `record:${record.id}`;
      nodes.push({
        id,
        type: 'entity',
        className: 'non-interactive',
        position: { x: 0, y: leftY + i * (CARD_H + RECORD_GAP) },
        selectable: false,
        data: {
          id,
          kind: 'entity',
          label: record.name,
          tag: SOURCE_LABEL[record.source] ?? record.source,
          icon: SOURCE_ICON[record.source] ?? 'database',
          color: 'primary',
          riskScore: { min: record.risk, max: record.risk },
          interactive: false,
        },
      });
      edges.push({
        id: `${id}->hero`,
        source: id,
        sourceHandle: 'out',
        target: 'hero',
        targetHandle: 'in',
        data: edgeData('entity', 'entity'),
      });
    });

    const items: Array<{ id: string; height: number; label: string; node: Omit<Node, 'position'> }> =
      [];
    if (alerts && alerts.total > 0) {
      const rows = Math.min(ALERT_ROWS, alerts.groups.length);
      items.push({
        id: 'alerts',
        height: sizes.alerts ?? CARD_H + rows * 24 + 46,
        label: 'Triggered',
        node: { id: 'alerts', type: 'alerts', data: alerts },
      });
    }
    connections.forEach(({ entity: other, label }) => {
      const id = `entity:${other.id}`;
      items.push({
        id,
        height: CARD_H,
        label,
        node: {
          id,
          type: 'entity',
          data: {
            id,
            kind: 'entity',
            label: other.name,
            tag: [TYPE_LABEL[other.type], other.sources[0]].filter(Boolean).join(' · '),
            icon: EntityIconByType[other.type as EntityType],
            color: 'primary',
            riskScore: other.level === 'Unknown' ? undefined : { min: other.risk, max: other.risk },
            interactive: true,
            nodeClick: () => onSelect(other),
            toolbarItemsFn: () => [
              { iconType: 'bullseye', label: 'Spotlight', onClick: () => onSelect(other) },
              { iconType: 'maximize', label: 'Show entity details', onClick: () => onShowDetails(other) },
            ],
          },
        },
      });
    });

    const rightH = items.reduce((sum, { height }) => sum + height, 0) + ITEM_GAP * (items.length - 1);
    let y = Math.round(heroH / 2 - Math.max(rightH, CARD_H) / 2);
    nodes.push({
      id: 'label:right',
      type: 'columnLabel',
      position: { x: RIGHT_X, y: y - LABEL_OFFSET },
      data: { label: items.length ? 'Connected to' : 'No connections in the last 24 hours' },
      selectable: false,
    });
    items.forEach(({ id, height, label, node }) => {
      const pillId = `pill:${id}`;
      nodes.push({ ...node, position: { x: RIGHT_X, y } } as Node);
      nodes.push({
        id: pillId,
        type: 'relationship',
        position: { x: PILL_X, y: Math.round(y + height / 2 - 10) },
        selectable: false,
        data: { id: pillId, kind: 'relationship', label },
      });
      edges.push(
        {
          id: `hero->${pillId}`,
          source: 'hero',
          sourceHandle: 'out',
          target: pillId,
          targetHandle: 'in',
          data: edgeData('entity', 'relationship'),
        },
        {
          id: `${pillId}->${id}`,
          source: pillId,
          sourceHandle: 'out',
          target: id,
          targetHandle: 'in',
          data: edgeData('relationship', 'entity'),
        }
      );
      y += height + ITEM_GAP;
    });
    return { nodes, edges };
  }, [entity, hero, connections, alerts, onSelect, onShowDetails, sizes]);

const SpotlightFlow: React.FC<SpotlightCanvasProps & SpotlightCanvasOptions> = ({
  useLayout = useDefaultLayout,
  nodeTypes = SPOTLIGHT_NODE_TYPES,
  Minimap: CustomMinimap,
  backgroundColor,
  displayOptions = DISPLAY_OPTIONS,
  topRight,
  bottomCenter,
  stepperOnTop = false,
  stepperLeading,
  stepperTrailing,
  measureEntityNodes = false,
  ...props
}) => {
  const { entity, queue, reviewed, entities, allEntitiesLink, onSelect } = props;
  const { fitView } = useReactFlow();
  const flowWidth = useStore((state) => state.width);
  const flowHeight = useStore((state) => state.height);
  // Flips once newly added nodes are measured, so the view refits to them too.
  const isMeasured = useNodesInitialized();
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const { nodes: layoutNodes, edges } = useLayout(props, sizes);
  const [nodes, setNodes, onNodesChangeBase] = useNodesState<Node>([]);

  useEffect(() => setNodes(layoutNodes), [layoutNodes, setNodes]);
  useEffect(() => setSizes({}), [entity.id]);
  useEffect(() => {
    const timer = setTimeout(() => fitView(FIT), 60);
    return () => clearTimeout(timer);
  }, [
    entity.id,
    sizes.hero,
    // Cards that grow with metadata change the size of the whole graph.
    measureEntityNodes ? sizes : undefined,
    layoutNodes.length,
    isMeasured,
    fitView,
    flowWidth,
    flowHeight,
  ]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      onNodesChangeBase(changes);
      const measured: Record<string, number> = {};
      changes.forEach((change) => {
        const isMeasuredNode =
          MEASURED_NODES.includes(change.id) ||
          (measureEntityNodes && ENTITY_NODE_ID.test(change.id));
        if (change.type === 'dimensions' && change.dimensions && isMeasuredNode) {
          measured[change.id] = Math.round(change.dimensions.height);
        }
      });
      if (Object.keys(measured).length) {
        setSizes((current) =>
          Object.entries(measured).some(([id, h]) => Math.abs((current[id] ?? 0) - h) > 1)
            ? { ...current, ...measured }
            : current
        );
      }
    },
    [onNodesChangeBase, measureEntityNodes]
  );

  // The Graph's cards draw their metadata panel even when it has nothing to show.
  const hasEntityMetadata = Object.values(displayOptions.entity).some(Boolean);

  const minimapNodes = useMemo(
    () =>
      nodes
        .filter(({ type }) => type !== 'columnLabel')
        .map((node) => ({ ...node, data: { ...node.data, kind: 'card' } })) as never,
    [nodes]
  );

  const stepper = (
    <QueueStepper
      queue={queue}
      current={entity}
      reviewed={reviewed}
      onSelect={onSelect}
      leading={stepperLeading}
      trailing={stepperTrailing}
    />
  );

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={FIT}
      minZoom={0.1}
      maxZoom={1.3}
      nodesDraggable={false}
      nodesConnectable={false}
      edgesFocusable={false}
      proOptions={{ hideAttribution: true }}
      css={css`
        [data-test-subj='${GRAPH_ENTITY_NODE_ID}'] > div {
          height: auto;
        }
        [data-test-subj='${GRAPH_ENTITY_NODE_LAYERS_PANEL_ID}'] {
          ${hasEntityMetadata ? '' : 'display: none;'}
        }
        div:has(> [data-test-subj='${GRAPH_ENTITY_NODE_BUTTON_ID}']) {
          top: 0;
          left: 0;
        }
        .react-flow__node-hero,
        .react-flow__node-alerts,
        .react-flow__node-attacks {
          cursor: default;
        }
      `}
    >
      <Panel position="top-right">
        {topRight ?? (
          <EntitySearch entities={entities} allEntitiesLink={allEntitiesLink} onSelect={onSelect} />
        )}
      </Panel>
      <Panel position="bottom-left">
        <Controls fitViewOptions={FIT} nodeIdsToCenterOn={['hero']} />
      </Panel>
      {stepperOnTop && <Panel position="top-center">{stepper}</Panel>}
      <Panel position="bottom-center">
        {stepperOnTop ? (
          bottomCenter
        ) : bottomCenter ? (
          <div css={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {bottomCenter}
            {stepper}
          </div>
        ) : (
          stepper
        )}
      </Panel>
      <Background id="eaSpotlightBackground" bgColor={backgroundColor} />
      {CustomMinimap ? <CustomMinimap nodes={nodes} /> : <Minimap nodesState={minimapNodes} />}
    </ReactFlow>
  );
};

export const SpotlightCanvas: React.FC<SpotlightCanvasProps & SpotlightCanvasOptions> = (props) => (
  <GraphDisplayOptionsContext.Provider value={props.displayOptions ?? DISPLAY_OPTIONS}>
    <SvgDefsMarker />
    <ReactFlowProvider>
      <SpotlightFlow {...props} />
    </ReactFlowProvider>
    <GlobalGraphStyles />
  </GraphDisplayOptionsContext.Provider>
);
