/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { EntityNodeViewModel, EventNodeViewModel, NodeViewModel } from '../types';
import {
  GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID,
  GRAPH_CALLOUT_NO_DATA_ID,
  GRAPH_CALLOUT_NO_RELATIONSHIPS_ID,
  GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID,
} from '../test_ids';
import { GraphCallouts } from './graph_callouts';

const EUI_DISMISS_CALLOUT_BUTTON_ID = 'euiDismissCalloutButton';

const createEntityNode = (overrides: Partial<EntityNodeViewModel> = {}): EntityNodeViewModel => ({
  id: 'user:alice',
  label: 'alice',
  color: 'primary',
  kind: 'entity',
  tag: 'User',
  riskScore: { min: 50, max: 50 },
  documentsData: [{ id: 'user:alice', type: 'entity', entity: { availableInEntityStore: true } }],
  ...overrides,
});

const createNotEnrichedEntityNode = (): EntityNodeViewModel =>
  createEntityNode({
    id: 'user:bob',
    label: 'bob',
    riskScore: undefined,
    documentsData: [{ id: 'user:bob', type: 'entity', entity: { availableInEntityStore: false } }],
  });

const createGroupedEntityNode = (availableInEntityStore: [boolean, boolean]): EntityNodeViewModel =>
  createEntityNode({
    id: 'users-group',
    label: 'Users',
    tag: 'Users',
    riskScore: undefined,
    documentsData: [
      {
        id: 'user:carol',
        type: 'entity',
        entity: { availableInEntityStore: availableInEntityStore[0] },
      },
      {
        id: 'user:dave',
        type: 'entity',
        entity: { availableInEntityStore: availableInEntityStore[1] },
      },
    ],
  });

const createUnknownTargetNode = (): EntityNodeViewModel => ({
  id: 'unknown-1',
  label: 'Unknown',
  color: 'primary',
  kind: 'entity',
  documentsData: [],
});

const createLabelNode = (): EventNodeViewModel => ({
  id: 'label-1',
  label: 'ConsoleLogin',
  color: 'primary',
  kind: 'event',
});

const renderCallouts = (nodes: NodeViewModel[] | undefined, isFetching = false) =>
  render(<GraphCallouts nodes={nodes} isFetching={isFetching} />);

const dismissCallout = (calloutTestId: string) => {
  fireEvent.click(
    within(screen.getByTestId(calloutTestId)).getByTestId(EUI_DISMISS_CALLOUT_BUTTON_ID)
  );
};

describe('GraphCallouts', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('while data is not settled', () => {
    it('renders nothing before the first response arrives', () => {
      const { container } = renderCallouts(undefined);

      expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing while fetching', () => {
      const { container } = renderCallouts([], true);

      expect(container).toBeEmptyDOMElement();
    });
  });

  describe('no data callout', () => {
    it('renders when the graph has no nodes', () => {
      renderCallouts([]);

      expect(screen.getByTestId(GRAPH_CALLOUT_NO_DATA_ID)).toHaveTextContent(
        'No data available · No events were found.'
      );
      expect(screen.queryByTestId(GRAPH_CALLOUT_NO_RELATIONSHIPS_ID)).not.toBeInTheDocument();
    });

    it('hides after being dismissed', () => {
      renderCallouts([]);

      dismissCallout(GRAPH_CALLOUT_NO_DATA_ID);

      expect(screen.queryByTestId(GRAPH_CALLOUT_NO_DATA_ID)).not.toBeInTheDocument();
    });
  });

  describe('no relationships callout', () => {
    it('renders when the graph contains only entity nodes', () => {
      renderCallouts([createEntityNode()]);

      expect(screen.getByTestId(GRAPH_CALLOUT_NO_RELATIONSHIPS_ID)).toHaveTextContent(
        'No connections found · No events or relationships were found for this entity.'
      );
      expect(screen.queryByTestId(GRAPH_CALLOUT_NO_DATA_ID)).not.toBeInTheDocument();
    });

    it('does not render when the graph contains connector nodes', () => {
      renderCallouts([createEntityNode(), createLabelNode()]);

      expect(screen.queryByTestId(GRAPH_CALLOUT_NO_RELATIONSHIPS_ID)).not.toBeInTheDocument();
    });

    it('hides after being dismissed', () => {
      renderCallouts([createEntityNode()]);

      dismissCallout(GRAPH_CALLOUT_NO_RELATIONSHIPS_ID);

      expect(screen.queryByTestId(GRAPH_CALLOUT_NO_RELATIONSHIPS_ID)).not.toBeInTheDocument();
    });
  });

  describe('entity metadata unavailable callout', () => {
    it('renders when no entity is enriched by the Entity Store', () => {
      renderCallouts([createNotEnrichedEntityNode(), createLabelNode(), createUnknownTargetNode()]);

      expect(screen.getByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).toHaveTextContent(
        'Entity metadata not available yet'
      );
    });

    it('does not render when at least one entity is enriched', () => {
      renderCallouts([createEntityNode(), createLabelNode(), createNotEnrichedEntityNode()]);

      expect(screen.queryByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).not.toBeInTheDocument();
    });

    it('does not render when an entity inside a grouped node is enriched', () => {
      renderCallouts([createGroupedEntityNode([false, true]), createLabelNode()]);

      expect(screen.queryByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).not.toBeInTheDocument();
    });

    it('renders when no entity inside a grouped node is enriched', () => {
      renderCallouts([createGroupedEntityNode([false, false]), createLabelNode()]);

      expect(screen.getByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).toBeInTheDocument();
    });

    it('does not render when every other entity is an unknown target', () => {
      renderCallouts([createEntityNode(), createLabelNode(), createUnknownTargetNode()]);

      expect(screen.queryByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).not.toBeInTheDocument();
    });

    it('hides after being dismissed', () => {
      renderCallouts([createNotEnrichedEntityNode(), createLabelNode()]);

      dismissCallout(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID);

      expect(screen.queryByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).not.toBeInTheDocument();
    });
  });

  describe('unknown entities callout', () => {
    it('renders when the graph contains an unknown target node', () => {
      renderCallouts([createEntityNode(), createLabelNode(), createUnknownTargetNode()]);

      expect(screen.getByTestId(GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID)).toHaveTextContent(
        'Unknown entities detected · Some target entities could not be identified'
      );
    });

    it('does not render when every entity node is tagged', () => {
      renderCallouts([createEntityNode(), createLabelNode()]);

      expect(screen.queryByTestId(GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID)).not.toBeInTheDocument();
    });

    it('hides after being dismissed without affecting other callouts', () => {
      renderCallouts([createNotEnrichedEntityNode(), createLabelNode(), createUnknownTargetNode()]);

      dismissCallout(GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID);

      expect(screen.queryByTestId(GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID)).not.toBeInTheDocument();
      expect(screen.getByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).toBeInTheDocument();
    });
  });

  describe('dismissal persistence', () => {
    it.each<[string, string, NodeViewModel[]]>([
      ['no data', GRAPH_CALLOUT_NO_DATA_ID, []],
      ['no relationships', GRAPH_CALLOUT_NO_RELATIONSHIPS_ID, [createEntityNode()]],
      [
        'entity metadata unavailable',
        GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID,
        [createNotEnrichedEntityNode(), createLabelNode()],
      ],
      [
        'unknown entities',
        GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID,
        [createEntityNode(), createLabelNode(), createUnknownTargetNode()],
      ],
    ])('keeps the %s callout hidden after the graph is reopened', (_name, calloutTestId, nodes) => {
      const { unmount } = renderCallouts(nodes);
      dismissCallout(calloutTestId);
      unmount();

      renderCallouts(nodes);

      expect(screen.queryByTestId(calloutTestId)).not.toBeInTheDocument();
    });

    it('keeps other callouts visible after the graph is reopened', () => {
      const nodes = [createNotEnrichedEntityNode(), createLabelNode(), createUnknownTargetNode()];
      const { unmount } = renderCallouts(nodes);
      dismissCallout(GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID);
      unmount();

      renderCallouts(nodes);

      expect(screen.queryByTestId(GRAPH_CALLOUT_UNKNOWN_ENTITIES_ID)).not.toBeInTheDocument();
      expect(screen.getByTestId(GRAPH_CALLOUT_METADATA_UNAVAILABLE_ID)).toBeInTheDocument();
    });
  });
});
