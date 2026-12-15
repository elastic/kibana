/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DESTINATION_NODE_TYPE,
  PROCESSING_NODE_TYPE,
  ROUTING_NODE_TYPE,
  SOURCE_NODE_TYPE,
  type ClassicCanvasNode,
} from '../types';
import { describeMapNode, getEditNodeMessage, getExplainNodeMessage } from './describe_map_node';

const position = { x: 0, y: 0 };

const nodes = {
  source: {
    id: 'source',
    type: SOURCE_NODE_TYPE,
    position,
    data: { sourceId: 'cash-in', title: 'Cash endpoint', subtitle: 'OTLP' },
  },
  destination: {
    id: 'destination',
    type: DESTINATION_NODE_TYPE,
    position,
    data: { destinationId: 'cash-logs', title: 'Cash logs', hasSavedSource: true },
  },
  routing: {
    id: 'routing',
    type: ROUTING_NODE_TYPE,
    position,
    data: { pipelineId: 'shop', title: 'Routing', rules: [] },
  },
  processing: {
    id: 'processing',
    type: PROCESSING_NODE_TYPE,
    position,
    data: {
      ref: { kind: 'pipeline', pipelineId: 'shop' },
      title: 'Processing',
      processorCount: 1,
      editable: true,
      output: 'connect',
    },
  },
  ruleProcessing: {
    id: 'rule-processing',
    type: PROCESSING_NODE_TYPE,
    position,
    data: {
      ref: { kind: 'route', pipelineId: 'shop', routeIndex: 0 },
      title: 'Processing',
      processorCount: 1,
      editable: true,
      output: 'connect',
    },
  },
} satisfies Record<string, ClassicCanvasNode>;

describe('describeMapNode', () => {
  it('names a source and a destination by title and id', () => {
    expect(describeMapNode(nodes.source)).toBe('the source "Cash endpoint" (id "cash-in")');
    expect(describeMapNode(nodes.destination)).toBe('the destination "Cash logs" (id "cash-logs")');
  });

  it('names a routing and a processing node by their pipeline', () => {
    expect(describeMapNode(nodes.routing)).toBe('the routing node of pipeline "shop"');
    expect(describeMapNode(nodes.processing)).toBe('the processing node of pipeline "shop"');
  });

  it('counts the rule of a processing node from one', () => {
    expect(describeMapNode(nodes.ruleProcessing)).toBe(
      'the processing node of routing rule 1 of pipeline "shop"'
    );
  });

  it('cannot name a node the unit has no id for', () => {
    expect(
      describeMapNode({ ...nodes.source, data: { title: 'New source', subtitle: 'OTLP' } })
    ).toBeUndefined();
    expect(
      describeMapNode({ ...nodes.destination, data: { title: 'New', hasSavedSource: false } })
    ).toBeUndefined();
  });
});

describe('node messages', () => {
  it('asks a whole question to explain a node', () => {
    expect(getExplainNodeMessage('the routing node of pipeline "shop"')).toBe(
      'Explain the routing node of pipeline "shop": what reaches it, what it does with it, and where the data goes next. Also say how it is running: its numbers, and any errors on it.'
    );
  });

  it('leaves the edit for the user to finish', () => {
    expect(getEditNodeMessage('the routing node of pipeline "shop"')).toBe(
      'For the routing node of pipeline "shop": '
    );
  });
});
