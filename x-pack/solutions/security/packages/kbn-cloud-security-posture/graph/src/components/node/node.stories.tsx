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

import '@xyflow/react/dist/style.css';
import { GlobalGraphStyles } from '../graph/styles';
import {
  DEFAULT_GRAPH_DISPLAY_OPTIONS,
  GraphDisplayOptionsContext,
} from '../graph/graph_display_options_context';

/** Static toolbar items used in Storybook to preview the node toolbar. */
const storybookToolbarItems = () => [
  { iconType: 'cluster', label: 'Show entity relationships', onClick: () => {} },
  { iconType: 'sortRight', label: "Show this entity's actions", onClick: () => {} },
  { iconType: 'sortLeft', label: 'Show actions done to this entity', onClick: () => {} },
  { iconType: 'analyzeEvent', label: 'Show related events', onClick: () => {} },
  { iconType: 'maximize', label: 'Show entity details', onClick: () => {} },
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

const riskUseCases = {
  'No risk score': {},
  'Score and level': { riskScore: { min: 45, max: 45 } },
  'Score increase': {
    riskScore: { min: 93, max: 93 },
    documentsData: [
      { id: 'risk-up', type: 'entity', entity: { riskLevel: 'Critical', riskScoreChange: 24 } },
    ],
  },
  'Score decrease': {
    riskScore: { min: 32.5, max: 32.5 },
    documentsData: [{ id: 'risk-down', type: 'entity', entity: { riskScoreChange: -8.25 } }],
  },
  'No change': {
    riskScore: { min: 72, max: 72 },
    documentsData: [{ id: 'risk-flat', type: 'entity', entity: { riskScoreChange: 0 } }],
  },
};

/** Origin risk score section with the score, level and change over the graph time range. */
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
      position: { x: 0, y: index * 340 },
    }));

    return (
      <GraphDisplayOptionsContext.Provider
        value={{ ...DEFAULT_GRAPH_DISPLAY_OPTIONS, timeRange: { from: 'now-24h', to: 'now' } }}
      >
        <ReactFlow fitView attributionPosition={undefined} nodeTypes={nodeTypes} nodes={nodes}>
          <Controls />
          <Background />
        </ReactFlow>
        <GlobalGraphStyles />
      </GraphDisplayOptionsContext.Provider>
    );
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
