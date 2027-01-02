/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { pick } from 'lodash';
import { ReactFlow, Controls, Background } from '@xyflow/react';
import type { Meta, StoryFn, StoryObj } from '@storybook/react';
import type { NodeViewModel } from '../types';
import { GlobalStylesStorybookDecorator } from '../../../.storybook/decorators';
import { EntityCardNode } from '.';
import {
  ENTITY_NODE_BADGES_ROW_HEIGHT,
  ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT,
  NODE_HEIGHT,
} from './styles';

import '@xyflow/react/dist/style.css';
import { GlobalGraphStyles } from '../graph/styles';
import { GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID } from '../test_ids';

/** Static toolbar items used in Storybook to preview the node toolbar. */
const storybookToolbarItems = () => [
  { iconType: 'cluster', label: 'Show entity relationships', onClick: () => {} },
  { iconType: 'sortRight', label: "Show this entity's actions", onClick: () => {} },
  { iconType: 'sortLeft', label: 'Show actions done to this entity', onClick: () => {} },
  { iconType: 'cube', label: 'Show related events', onClick: () => {} },
  {
    iconType: 'maximize',
    label: 'Show entity details',
    onClick: () => {},
    // The AI summary's "View full summary" link reuses this action.
    testSubject: GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID,
  },
];

const meta: Meta<NodeViewModel> = {
  title: 'Components/Graph Components/Node',
  argTypes: {
    color: {
      options: ['primary', 'danger', 'warning'],
      control: { type: 'radio' },
    },
    expandButtonClick: { action: 'expandButtonClick' },
    toolbarItemsFn: { control: false },
    isOrigin: {
      control: { type: 'boolean' },
      description: 'Origin entity — draws the starting point highlight ring',
    },
  },
  args: {
    id: 'siem-windows',
    label: 'tin-mpb-pro-15',
    tag: 'Host',
    ips: [
      '10.200.0.202',
      '192.14.29.80',
      '192.14.29.80',
      '74.25.14.20',
      '192.14.29.80',
      '10.200.0.202',
    ],
    countryCodes: ['us', 'ru', 'es', 'us', 'us'],
    count: 5,
    color: 'primary',
    kind: 'entity',
    icon: 'aws',
    interactive: true,
    toolbarItemsFn: storybookToolbarItems,
    isOrigin: false,
  },
  decorators: [GlobalStylesStorybookDecorator],
};

export default meta;

const nodeTypes = {
  entity: EntityCardNode,
};

const Template: StoryFn<NodeViewModel> = (args: NodeViewModel) => (
  <>
    <ReactFlow
      fitView
      attributionPosition={undefined}
      nodeTypes={nodeTypes}
      nodes={[
        {
          id: args.id,
          type: args.kind,
          data: pick(args, [
            'id',
            'tag',
            'label',
            'color',
            'icon',
            'count',
            'ips',
            'oss',
            'countryCodes',
            'interactive',
            'expandButtonClick',
            'toolbarItemsFn',
            'isOrigin',
            'documentsData',
            'riskScore',
            'assetCriticality',
          ]),
          position: { x: 0, y: 0 },
        },
      ]}
    >
      <Controls />
      <Background />
    </ReactFlow>
    <GlobalGraphStyles />
  </>
);

export const Node: StoryObj<NodeViewModel> = {
  render: Template,
};

/** Origin entity with the starting point highlight ring. */
export const OriginHighlight: StoryObj<NodeViewModel> = {
  render: Template,
  args: {
    isOrigin: true,
    count: 1,
  },
};

// A card is at most ~NODE_HEIGHT tall plus the badge row and the risk score section.
const RISK_STORY_CARD_SPACING =
  NODE_HEIGHT + ENTITY_NODE_BADGES_ROW_HEIGHT + ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT + 40;

const riskScoreChangeSince = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

const riskUseCases = {
  'No risk score': {},
  'Score and level': {
    riskScore: { min: 45, max: 45 },
    documentsData: [
      {
        id: 'risk-level',
        type: 'entity',
        entity: { engine_type: 'user', availableInEntityStore: true, riskLevel: 'Moderate' },
      },
    ],
  },
  'Score increase': {
    riskScore: { min: 93, max: 93 },
    documentsData: [
      {
        id: 'risk-up',
        type: 'entity',
        entity: {
          engine_type: 'user',
          availableInEntityStore: true,
          riskLevel: 'Critical',
          riskScoreChange: 24,
          riskScoreChangeSince,
        },
      },
    ],
  },
  'Score decrease': {
    riskScore: { min: 32.5, max: 32.5 },
    documentsData: [
      {
        id: 'risk-down',
        type: 'entity',
        entity: {
          engine_type: 'user',
          availableInEntityStore: true,
          riskLevel: 'Low',
          riskScoreChange: -8.25,
          riskScoreChangeSince,
        },
      },
    ],
  },
  'No change': {
    riskScore: { min: 72, max: 72 },
    documentsData: [
      {
        id: 'risk-flat',
        type: 'entity',
        entity: {
          engine_type: 'user',
          availableInEntityStore: true,
          riskLevel: 'High',
          riskScoreChange: 0,
          riskScoreChangeSince,
        },
      },
    ],
  },
};

/** Origin risk score section (score and change since its first score) under the badge row. */
export const RiskScoreChange: StoryObj = {
  parameters: {
    controls: { disable: true },
  },
  render: () => {
    const nodes = Object.entries(riskUseCases).map(([useCaseName, props], index) => ({
      id: useCaseName,
      type: 'entity',
      data: {
        id: useCaseName,
        label: 'alice@example.com',
        tag: 'User',
        kind: 'entity',
        color: 'primary',
        icon: 'user',
        interactive: true,
        isOrigin: true,
        ...props,
      },
      position: { x: 0, y: index * RISK_STORY_CARD_SPACING },
    }));

    return (
      <>
        <ReactFlow fitView attributionPosition={undefined} nodeTypes={nodeTypes} nodes={nodes}>
          <Controls />
          <Background />
        </ReactFlow>
        <GlobalGraphStyles />
      </>
    );
  },
};

/** Origin entity card with a long AI summary: the text is clamped to 5 lines. */
export const OriginWithAiSummary: StoryObj<NodeViewModel> = {
  render: Template,
  args: {
    isOrigin: true,
    count: 1,
    label: 'CORP\\jdoe_admin',
    tag: 'User',
    icon: 'user',
    documentsData: [
      {
        id: 'siem-windows',
        type: 'entity',
        entity: {
          engine_type: 'user',
          availableInEntityStore: true,
          sub_type: 'Administrator',
          sources: ['active_directory'],
          aiSummary: {
            text: 'CORP\\jdoe_admin is critical risk, up 31.0 in the last 24 hours. Most of it comes from 8 open alerts, led by "Mass file download from SharePoint". It is on the Privileged users watchlist, which raises the stakes. Start with the critical-severity alerts, then look at what it connects to. This extra sentence makes the summary long enough to be truncated with an ellipsis.',
          },
        },
      },
    ],
  },
};

const originEntity = {
  engine_type: 'host',
  availableInEntityStore: true,
  riskLevel: 'High',
} as const;

const originBadgesArgs = {
  isOrigin: true,
  count: 1,
  label: 'tin-mpb-pro-15',
  tag: 'Host',
  icon: 'storage',
  riskScore: { min: 72, max: 72 },
} as const;

/** Origin entity in the Entity Store: type, source and risk level badges, and the risk score. */
export const OriginWithHeaderBadges: StoryObj<NodeViewModel> = {
  render: Template,
  args: {
    ...originBadgesArgs,
    documentsData: [{ id: 'siem-windows', type: 'entity', entity: { ...originEntity } }],
  },
};

/** Origin entity that is the target of a resolution group: "Resolved from N records". */
export const OriginResolvedGroup: StoryObj<NodeViewModel> = {
  render: Template,
  args: {
    ...originBadgesArgs,
    documentsData: [
      {
        id: 'siem-windows',
        type: 'entity',
        entity: { ...originEntity, resolvedFromCount: 3, riskLevel: 'Critical' },
      },
    ],
  },
};

/** Origin entity that is not in the Entity Store: only the "Observed" badge. */
export const OriginObserved: StoryObj<NodeViewModel> = {
  render: Template,
  args: {
    isOrigin: true,
    count: 1,
    label: 'tin-mpb-pro-15',
    tag: 'Host',
    icon: 'storage',
    documentsData: [
      { id: 'siem-windows', type: 'entity', entity: { availableInEntityStore: false } },
    ],
  },
};

/** Full origin card: badge row, risk score section with its change, and the AI summary. */
export const OriginFullCard: StoryObj<NodeViewModel> = {
  render: Template,
  args: {
    ...originBadgesArgs,
    label: 'CORP\\jdoe_admin',
    tag: 'User',
    icon: 'user',
    riskScore: { min: 93, max: 93 },
    documentsData: [
      {
        id: 'siem-windows',
        type: 'entity',
        entity: {
          engine_type: 'user',
          availableInEntityStore: true,
          riskLevel: 'Critical',
          riskScoreChange: 24,
          riskScoreChangeSince,
          sub_type: 'Administrator',
          sources: ['active_directory'],
          aiSummary: {
            text: 'CORP\\jdoe_admin is critical risk, up 24.0 in the last 24 hours. Most of it comes from 8 open alerts, led by "Mass file download from SharePoint". Start with the critical-severity alerts, then look at what it connects to.',
          },
        },
      },
    ],
  },
};

export const Colors: StoryObj = {
  parameters: {
    controls: { disable: true },
  },
  render: () => {
    const colorNodes = (['primary', 'danger', 'warning'] as const).map((color, index) => ({
      id: `color-${color}`,
      type: 'entity',
      data: {
        id: `color-${color}`,
        label: `${color} Node`,
        tag: 'Server',
        color,
        icon: 'storage',
        interactive: true,
        kind: 'entity',
      },
      position: { x: index * 200, y: 0 },
    }));

    return (
      <>
        <ReactFlow fitView attributionPosition={undefined} nodeTypes={nodeTypes} nodes={colorNodes}>
          <Controls />
          <Background />
        </ReactFlow>
        <GlobalGraphStyles />
      </>
    );
  },
};

const detailsUseCases = {
  'No details': {},
  'Only Tag': { tag: 'Host' },
  'Tag and IPs': { tag: 'Host', ips: ['10.200.0.202', '74.25.14.20'] },
  'Tag and Country Codes': { tag: 'Host', countryCodes: ['us', 'fr', 'es'] },
  'Tag and Count > 1': { tag: 'Host', count: 2 },
  Everything: {
    tag: 'Host',
    count: 2,
    ips: ['10.200.0.202', '74.25.14.20'],
    countryCodes: ['us', 'fr', 'es'],
  },
};

export const Details: StoryObj = {
  parameters: {
    controls: { disable: true },
  },
  render: () => {
    const nodes = Object.entries(detailsUseCases).map(([useCaseName, props], index) => ({
      id: useCaseName,
      type: 'entity',
      data: {
        id: useCaseName,
        kind: 'entity',
        color: 'primary',
        icon: 'storage',
        interactive: true,
        ...props,
      },
      position: { x: index * 200, y: 0 },
    }));

    return (
      <>
        <ReactFlow fitView attributionPosition={undefined} nodeTypes={nodeTypes} nodes={nodes}>
          <Controls />
          <Background />
        </ReactFlow>
        <GlobalGraphStyles />
      </>
    );
  },
};

export const Interactivity: StoryObj = {
  parameters: {
    controls: { disable: true },
  },
  render: () => {
    const interactivityNodes = [
      {
        id: 'interactive-node',
        type: 'entity',
        data: {
          id: 'interactive-node',
          label: 'Interactive Node',
          tag: 'Host',
          color: 'primary',
          icon: 'gear',
          interactive: true,
          kind: 'entity',
          toolbarItemsFn: storybookToolbarItems,
        },
        position: { x: 0, y: 0 },
      },
      {
        id: 'non-interactive-node',
        type: 'entity',
        data: {
          id: 'non-interactive-node',
          label: 'Non-Interactive Node',
          tag: 'Host',
          color: 'primary',
          icon: 'gear',
          interactive: false,
          kind: 'entity',
        },
        position: { x: 200, y: 0 },
      },
    ];

    return (
      <>
        <ReactFlow
          fitView
          attributionPosition={undefined}
          nodeTypes={nodeTypes}
          nodes={interactivityNodes}
        >
          <Controls />
          <Background />
        </ReactFlow>
        <GlobalGraphStyles />
      </>
    );
  },
};
