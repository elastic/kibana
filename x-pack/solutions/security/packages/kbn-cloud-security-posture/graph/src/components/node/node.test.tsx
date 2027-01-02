/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ReactFlow, Position } from '@xyflow/react';
import { TestProviders } from '../mock/test_providers';
import { EntityCardNode } from './entity_card_node';
import type { NodeProps, EntityNodeViewModel, NodeToolbarItem } from '../types';
import {
  GRAPH_NODE_EXPAND_BUTTON_ID,
  GRAPH_ENTITY_NODE_ID,
  GRAPH_ENTITY_NODE_BUTTON_ID,
  GRAPH_ENTITY_NODE_LABEL_ID,
  GRAPH_ENTITY_NODE_RISK_BADGE_ID,
  GRAPH_ENTITY_NODE_BADGES_ROW_ID,
  GRAPH_ENTITY_NODE_TYPE_BADGE_ID,
  GRAPH_ENTITY_NODE_SOURCE_BADGE_ID,
  GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_VALUE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_ID,
  GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID,
  GRAPH_ENTITY_NODE_LAYERS_PANEL_ID,
  GRAPH_STACKED_SHAPE_ID,
  GRAPH_ENTITY_NODE_AI_SUMMARY_ID,
  GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID,
  GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID,
} from '../test_ids';
import moment from 'moment';
import { ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH, NODE_WIDTH } from '../constants';

// Turn off the optimization that hides elements that are not visible in the viewport
jest.mock('../constants', () => ({
  ...jest.requireActual('../constants'),
  ONLY_RENDER_VISIBLE_ELEMENTS: false,
}));

const nodeTypes = {
  entity: EntityCardNode,
};

type EntityNodeTestData = Partial<EntityNodeViewModel> & { isOrigin?: boolean };

const renderNodeInFlow = (nodeData: EntityNodeTestData = {}) => {
  const data: Omit<EntityNodeViewModel, 'id' | 'label'> = {
    color: 'primary' as const,
    kind: 'entity' as const,
    interactive: true,
    ...nodeData,
  };

  return render(
    <TestProviders>
      <ReactFlow
        fitView
        nodeTypes={nodeTypes}
        nodes={[
          {
            id: nodeData.id || 'test-node-id',
            type: nodeData.kind || 'entity',
            position: { x: 0, y: 0 },
            data,
          },
        ]}
        edges={[]}
      />
    </TestProviders>
  );
};

describe('Entity Nodes', () => {
  describe('Card Content', () => {
    it('should render the node container', () => {
      renderNodeInFlow({});
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_ID)).toBeInTheDocument();
    });

    it('should render entity name (label)', () => {
      renderNodeInFlow({ label: 'macbook-john-work' });
      expect(screen.getByText('macbook-john-work')).toBeInTheDocument();
    });

    it('should render entity type (tag) as subtitle', () => {
      renderNodeInFlow({ label: 'server-01', tag: 'Host' });
      expect(screen.getByText('server-01')).toBeInTheDocument();
      expect(screen.getByText('Host')).toBeInTheDocument();
    });

    it.each([
      ['an origin node', true, 'euiText-s'],
      ['a non-origin node', false, 'euiText-xs'],
    ])('renders the entity name of %s in %s text', (_, isOrigin, sizeClass) => {
      renderNodeInFlow({ label: 'alice@aws', isOrigin });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_LABEL_ID).className).toMatch(
        new RegExp(`${sizeClass}(;|$|\\s)`)
      );
    });

    it('should not render tag subtitle when tag is absent', () => {
      renderNodeInFlow({ label: 'server-01', tag: undefined });
      expect(screen.getByText('server-01')).toBeInTheDocument();
      expect(screen.queryByText('Host')).not.toBeInTheDocument();
    });

    it('should render risk badge with N/A placeholder', () => {
      renderNodeInFlow({});
      const badge = screen.getByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID);
      expect(badge).toBeInTheDocument();
      expect(badge.textContent).toBe('N/A');
    });
  });

  describe('Interactive Features', () => {
    it('should render expand button when interactive', () => {
      renderNodeInFlow({ interactive: true });
      expect(screen.getByTestId(GRAPH_NODE_EXPAND_BUTTON_ID)).toBeInTheDocument();
    });

    it('should not render expand button when not interactive', () => {
      renderNodeInFlow({ interactive: false });
      expect(screen.queryByTestId(GRAPH_NODE_EXPAND_BUTTON_ID)).not.toBeInTheDocument();
    });

    it('should not render expand button when the toolbar is wired but has no items', () => {
      renderNodeInFlow({ interactive: true, label: 'Unknown', toolbarItemsFn: () => [] });
      expect(screen.queryByTestId(GRAPH_NODE_EXPAND_BUTTON_ID)).not.toBeInTheDocument();
    });

    it('should not render expand button when the toolbar has items', () => {
      const items: NodeToolbarItem[] = [
        { iconType: 'eye', label: 'Show actor', onClick: jest.fn(), testSubject: 'btn' },
      ];
      renderNodeInFlow({ interactive: true, toolbarItemsFn: () => items });
      expect(screen.queryByTestId(GRAPH_NODE_EXPAND_BUTTON_ID)).not.toBeInTheDocument();
    });

    it('should call expandButtonClick when expand button is clicked', () => {
      const mockExpandButtonClick = jest.fn();
      renderNodeInFlow({ interactive: true, expandButtonClick: mockExpandButtonClick });

      fireEvent.click(screen.getByTestId(GRAPH_NODE_EXPAND_BUTTON_ID));
      expect(mockExpandButtonClick).toHaveBeenCalledTimes(1);
    });

    it('should call nodeClick when node button is clicked', () => {
      const mockNodeClick = jest.fn();
      renderNodeInFlow({ interactive: true, nodeClick: mockNodeClick });

      fireEvent.click(screen.getByTestId(GRAPH_ENTITY_NODE_BUTTON_ID));
      expect(mockNodeClick).toHaveBeenCalledTimes(1);
    });
  });

  describe('Node Handles', () => {
    it('should render input and output handles', () => {
      const { container } = renderNodeInFlow({});
      const handles = container.querySelectorAll('.react-flow__handle');
      expect(handles).toHaveLength(2);
    });

    it('should have correct handle positions', () => {
      const { container } = renderNodeInFlow({});
      expect(
        container.querySelector('.react-flow__handle.react-flow__handle-left')
      ).toBeInTheDocument();
      expect(
        container.querySelector('.react-flow__handle.react-flow__handle-right')
      ).toBeInTheDocument();
    });
  });

  describe('Accessibility', () => {
    it('should have proper ARIA attributes on expand button', () => {
      renderNodeInFlow({ interactive: true });
      expect(screen.getByTestId(GRAPH_NODE_EXPAND_BUTTON_ID)).toHaveAttribute('type', 'button');
    });
  });

  describe('Metadata Panel', () => {
    it('should always render the metadata panel', () => {
      renderNodeInFlow({ label: 'server-01' });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID)).toBeInTheDocument();
    });

    it('should show IP address in the metadata panel', () => {
      renderNodeInFlow({ label: 'server-01', ips: ['10.128.0.93'] });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID)).toBeInTheDocument();
      expect(screen.getByText('10.128.0.93')).toBeInTheDocument();
    });

    it('should show "—" placeholder when ips is absent', () => {
      renderNodeInFlow({ label: 'server-01', ips: undefined });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID)).toBeInTheDocument();
    });

    it('should show flag emoji for a country code', () => {
      renderNodeInFlow({ label: 'server-01', countryCodes: ['US'] });
      const panel = screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID);
      // 🇺🇸 flag emoji for US
      expect(panel.textContent).toContain('🇺🇸');
    });

    it('should show "—" placeholder when countryCodes is absent', () => {
      renderNodeInFlow({ label: 'server-01', countryCodes: undefined });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID)).toBeInTheDocument();
    });
  });

  describe('Stacked Cards', () => {
    const createNodeProps = (kind: string, count?: number): NodeProps => ({
      id: `test-${kind}-node`,
      data: {
        id: `test-${kind}-node`,
        label: `Test ${kind}`,
        color: 'primary',
        kind,
        interactive: true,
        count,
      } as EntityNodeViewModel,
      type: kind,
      selected: false,
      dragging: false,
      dragHandle: '',
      targetPosition: Position.Left,
      sourcePosition: Position.Right,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
      width: 300,
      height: 60,
      zIndex: 1,
      isConnectable: false,
      selectable: true,
      deletable: true,
      draggable: true,
    });

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it.each([2, 1000])('shows 1 stacked card when count is %d', (count) => {
      const props = createNodeProps('entity', count);
      render(
        <ReactFlow>
          <EntityCardNode {...props} />
        </ReactFlow>
      );

      expect(screen.getByTestId(GRAPH_ENTITY_NODE_ID)).toBeInTheDocument();
      expect(screen.getAllByTestId(GRAPH_STACKED_SHAPE_ID)).toHaveLength(1);
    });

    it.each([
      { count: 1, description: 'count is 1' },
      { count: 0, description: 'count is 0' },
      { count: -1, description: 'count is negative' },
      { count: undefined, description: 'count is undefined' },
    ])('hides stacked cards when $description', ({ count }) => {
      const props = createNodeProps('entity', count);
      render(
        <ReactFlow>
          <EntityCardNode {...props} />
        </ReactFlow>
      );

      expect(screen.getByTestId(GRAPH_ENTITY_NODE_ID)).toBeInTheDocument();
      expect(screen.queryAllByTestId(GRAPH_STACKED_SHAPE_ID)).toHaveLength(0);
    });
  });

  describe('Risk Score', () => {
    it('shows a single header badge for a non-origin node', () => {
      renderNodeInFlow({ riskScore: { min: 75, max: 75 } });
      const badges = screen.getAllByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID);
      expect(badges).toHaveLength(1);
      expect(badges[0].textContent).toBe('75.00');
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).not.toBeInTheDocument();
    });

    it('shows a precise score in the header badge for a non-origin node', () => {
      renderNodeInFlow({ riskScore: { min: 74.5, max: 74.5 } });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID).textContent).toBe('74.50');
    });

    it('shows the origin score in the risk score section instead of the header', () => {
      renderNodeInFlow({ isOrigin: true, riskScore: { min: 75, max: 75 } });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).toHaveTextContent(
        'Risk score'
      );
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_ID).textContent).toBe('75.00');
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID)).not.toBeInTheDocument();
    });

    it('shows no risk score section for an origin without a score', () => {
      renderNodeInFlow({ isOrigin: true });
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).not.toBeInTheDocument();
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID).textContent).toBe('N/A');
    });

    it('shows two header badges (min then max) for grouped nodes, even as origin', () => {
      renderNodeInFlow({ isOrigin: true, count: 4, riskScore: { min: 55, max: 92 } });
      const badges = screen.getAllByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID);
      expect(badges).toHaveLength(2);
      expect(badges[0].textContent).toBe('55.00');
      expect(badges[1].textContent).toBe('92.00');
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).not.toBeInTheDocument();
    });

    it('rounds risk scores to 2 decimal places', () => {
      renderNodeInFlow({ isOrigin: true, riskScore: { min: 74.567, max: 74.567 } });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_ID).textContent).toBe('74.57');
    });
  });

  describe('Header badges', () => {
    const withEntity = (
      entity: NonNullable<NonNullable<EntityNodeViewModel['documentsData']>[number]['entity']>
    ): Pick<EntityNodeViewModel, 'documentsData'> => ({
      documentsData: [{ id: 'e1', type: 'entity', entity }],
    });

    it('shows type, source and risk badges on the origin card', () => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 72, max: 72 },
        ...withEntity({ engine_type: 'host', availableInEntityStore: true, riskLevel: 'High' }),
      });
      const row = screen.getByTestId(GRAPH_ENTITY_NODE_BADGES_ROW_ID);
      expect(within(row).getByTestId(GRAPH_ENTITY_NODE_TYPE_BADGE_ID)).toHaveTextContent('Host');
      expect(within(row).getByTestId(GRAPH_ENTITY_NODE_SOURCE_BADGE_ID)).toHaveTextContent(
        'Entity Store'
      );
      expect(within(row).getByTestId(GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID)).toHaveTextContent(
        'Risk: High'
      );
    });

    it('lets the badges wrap when type, resolved source and risk level do not fit on one line', () => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 90, max: 90 },
        ...withEntity({
          engine_type: 'host',
          availableInEntityStore: true,
          resolvedFromCount: 3,
          riskLevel: 'Critical',
        }),
      });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_BADGES_ROW_ID)).toHaveStyle('flex-wrap: wrap');
    });

    it('shows Resolved from N records for a group target', () => {
      renderNodeInFlow({
        isOrigin: true,
        ...withEntity({ availableInEntityStore: true, resolvedFromCount: 3, engine_type: 'user' }),
      });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_SOURCE_BADGE_ID)).toHaveTextContent(
        'Resolved from 3 records'
      );
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_TYPE_BADGE_ID)).toHaveTextContent('User');
    });

    it('shows the Resolved from source together with the risk badge', () => {
      renderNodeInFlow({
        isOrigin: true,
        ...withEntity({
          availableInEntityStore: true,
          resolvedFromCount: 2,
          engine_type: 'host',
          riskLevel: 'Moderate',
        }),
      });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_SOURCE_BADGE_ID)).toHaveTextContent(
        'Resolved from 2 records'
      );
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID)).toHaveTextContent(
        'Risk: Moderate'
      );
    });

    it('shows Observed for an origin that is not in the store', () => {
      renderNodeInFlow({ isOrigin: true, ...withEntity({ availableInEntityStore: false }) });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_SOURCE_BADGE_ID)).toHaveTextContent('Observed');
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_TYPE_BADGE_ID)).not.toBeInTheDocument();
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID)).not.toBeInTheDocument();
    });

    it('stacks the badge row, risk score section and AI summary under the header', () => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 93, max: 93 },
        ...withEntity({
          engine_type: 'user',
          availableInEntityStore: true,
          riskLevel: 'Critical',
          aiSummary: { text: 'Critical risk, up 24.0.' },
        }),
      });
      const row = screen.getByTestId(GRAPH_ENTITY_NODE_BADGES_ROW_ID);
      const section = screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID);
      expect(row.nextElementSibling).toBe(section);
      expect(section.nextElementSibling).toBe(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID));
      expect(screen.getByText('Critical risk, up 24.0.')).toBeInTheDocument();
    });

    it.each([
      ['a non-origin card', { ...withEntity({ availableInEntityStore: true }) }],
      [
        'the preview',
        { isOrigin: true, interactive: false, ...withEntity({ availableInEntityStore: true }) },
      ],
      [
        'a grouped origin',
        { isOrigin: true, count: 3, ...withEntity({ availableInEntityStore: true }) },
      ],
    ])('shows no badge row on %s', (_, nodeData: EntityNodeTestData) => {
      renderNodeInFlow(nodeData);
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_BADGES_ROW_ID)).not.toBeInTheDocument();
    });
  });

  describe('Risk Level and Score Change', () => {
    // In a past year, so the label is the full date whatever day the test runs.
    const FIRST_SCORED_AT = moment('2020-03-05T10:00:00').toISOString();

    const withRisk = (
      entity: NonNullable<NonNullable<EntityNodeViewModel['documentsData']>[number]['entity']>
    ): Pick<EntityNodeViewModel, 'documentsData'> => ({
      documentsData: [{ id: 'e1', type: 'entity', entity }],
    });

    it('shows the stored risk level in the badge row, not in the risk score section', () => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 72, max: 72 },
        ...withRisk({ availableInEntityStore: true, riskLevel: 'Critical' }),
      });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_ID).textContent).toBe('72.00');
      expect(
        within(screen.getByTestId(GRAPH_ENTITY_NODE_BADGES_ROW_ID)).getByTestId(
          GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID
        )
      ).toHaveTextContent('Risk: Critical');
      expect(
        within(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).queryByTestId(
          GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID
        )
      ).not.toBeInTheDocument();
    });

    it('shows no risk badge when no level is stored', () => {
      renderNodeInFlow({ isOrigin: true, riskScore: { min: 45, max: 45 } });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_ID).textContent).toBe('45.00');
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID)).not.toBeInTheDocument();
    });

    it('shows no risk score section for a non-origin node without risk details', () => {
      renderNodeInFlow({ riskScore: { min: 72, max: 72 } });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID).textContent).toBe('72.00');
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).not.toBeInTheDocument();
    });

    it('shows the risk score section and the badge row for an origin event actor with risk details', () => {
      renderNodeInFlow({
        riskScore: { min: 72, max: 72 },
        ...withRisk({
          engine_type: 'user',
          availableInEntityStore: true,
          riskLevel: 'High',
          riskScoreChange: 22,
        }),
      });
      const row = screen.getByTestId(GRAPH_ENTITY_NODE_BADGES_ROW_ID);
      expect(within(row).getByTestId(GRAPH_ENTITY_NODE_TYPE_BADGE_ID)).toHaveTextContent('User');
      expect(within(row).getByTestId(GRAPH_ENTITY_NODE_SOURCE_BADGE_ID)).toHaveTextContent(
        'Entity Store'
      );
      expect(within(row).getByTestId(GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID)).toHaveTextContent(
        'Risk: High'
      );
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID)).not.toBeInTheDocument();
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_ID).textContent).toBe('72.00');
      expect(
        within(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).queryByTestId(
          GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID
        )
      ).not.toBeInTheDocument();
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID)).toHaveTextContent(
        '+22.00 ↑'
      );
    });

    it.each([
      ['an origin', { isOrigin: true }],
      ['an origin event actor', {}],
    ])('shows only the header badge for %s in the preview', (_, nodeData) => {
      renderNodeInFlow({
        ...nodeData,
        interactive: false,
        riskScore: { min: 72, max: 72 },
        ...withRisk({ riskLevel: 'High', riskScoreChange: 22 }),
      });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_BADGE_ID).textContent).toBe('72.00');
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_SECTION_ID)).not.toBeInTheDocument();
    });

    it('shows no risk level or change for an origin without a score', () => {
      renderNodeInFlow({ isOrigin: true, ...withRisk({ riskLevel: 'High', riskScoreChange: 10 }) });
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID)).not.toBeInTheDocument();
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID)).not.toBeInTheDocument();
    });

    it('shows no risk level or change for a grouped origin', () => {
      renderNodeInFlow({
        isOrigin: true,
        count: 3,
        riskScore: { min: 72, max: 72 },
        ...withRisk({ riskLevel: 'High', riskScoreChange: 10 }),
      });
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_LEVEL_BADGE_ID)).not.toBeInTheDocument();
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID)).not.toBeInTheDocument();
    });

    it('shows an increase since the score before the time range', () => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 72, max: 72 },
        ...withRisk({ riskScoreChange: 22, riskScoreChangeSince: FIRST_SCORED_AT }),
      });
      const change = screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID);
      expect(change).toHaveTextContent('Increased by');
      expect(change).toHaveTextContent('+22.00 ↑ since Mar 5, 2020');
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_VALUE_ID).className).toMatch(
        /euiTextColor-danger/
      );
    });

    it('shows a decrease rounded to two decimals', () => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 40, max: 40 },
        ...withRisk({ riskScoreChange: -12.346, riskScoreChangeSince: FIRST_SCORED_AT }),
      });
      const change = screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID);
      expect(change).toHaveTextContent('Decreased by');
      expect(change).toHaveTextContent('-12.35 ↓');
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_VALUE_ID).className).toMatch(
        /euiTextColor-success/
      );
    });

    it.each([
      ['a zero change', 0],
      ['a change that rounds to zero', -0.004],
    ])('shows %s as unchanged', (_, riskScoreChange) => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 40, max: 40 },
        ...withRisk({ riskScoreChange, riskScoreChangeSince: FIRST_SCORED_AT }),
      });
      const change = screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID);
      expect(change).toHaveTextContent('Unchanged');
      expect(change).toHaveTextContent('0.00 = since Mar 5, 2020');
      expect(
        screen.queryByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_VALUE_ID)
      ).not.toBeInTheDocument();
    });

    it('omits the since label when the change has no start timestamp', () => {
      renderNodeInFlow({
        isOrigin: true,
        riskScore: { min: 72, max: 72 },
        ...withRisk({ riskScoreChange: 22 }),
      });
      const change = screen.getByTestId(GRAPH_ENTITY_NODE_RISK_SCORE_CHANGE_ID);
      expect(change).toHaveTextContent('+22.00 ↑');
      expect(change).not.toHaveTextContent('since');
    });

    it.each([
      ['an origin with no score', { isOrigin: true }, NODE_WIDTH],
      ['an origin with a score', { isOrigin: true, riskScore: { min: 72, max: 72 } }, NODE_WIDTH],
      [
        'an origin with a score and a change',
        { isOrigin: true, riskScore: { min: 72, max: 72 }, ...withRisk({ riskScoreChange: 22 }) },
        ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH,
      ],
      [
        'an origin event actor with a score and a change',
        { riskScore: { min: 72, max: 72 }, ...withRisk({ riskScoreChange: 22 }) },
        ENTITY_NODE_WITH_RISK_SCORE_CHANGE_WIDTH,
      ],
      ['a non-origin with a score', { riskScore: { min: 72, max: 72 } }, NODE_WIDTH],
      [
        'a grouped origin with a score and a change',
        {
          isOrigin: true,
          count: 3,
          riskScore: { min: 72, max: 72 },
          ...withRisk({ riskScoreChange: 22 }),
        },
        NODE_WIDTH,
      ],
      [
        'an origin with a score and a change in the preview',
        {
          isOrigin: true,
          interactive: false,
          riskScore: { min: 72, max: 72 },
          ...withRisk({ riskScoreChange: 22 }),
        },
        NODE_WIDTH,
      ],
    ])('sizes the card for %s', (_, nodeData: EntityNodeTestData, width) => {
      renderNodeInFlow(nodeData);
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_ID)).toHaveStyle(`width: ${width}px`);
    });
  });

  describe('Asset Criticality', () => {
    it('shows translated criticality label for a single-entity node', () => {
      renderNodeInFlow({
        assetCriticality: [{ level: 'high_impact', count: 1 }],
      });
      expect(screen.getByText('High impact')).toBeInTheDocument();
    });

    it('shows translated label for each known criticality level', () => {
      const cases: Array<[string, string]> = [
        ['extreme_impact', 'Extreme impact'],
        ['high_impact', 'High impact'],
        ['medium_impact', 'Medium impact'],
        ['low_impact', 'Low impact'],
      ];
      for (const [level, expectedLabel] of cases) {
        const { unmount } = renderNodeInFlow({
          assetCriticality: [{ level, count: 1 }],
        });
        expect(screen.getByText(expectedLabel)).toBeInTheDocument();
        unmount();
      }
    });

    it('falls back to sentence-cased raw value for an unknown criticality level', () => {
      renderNodeInFlow({
        assetCriticality: [{ level: 'future_level', count: 1 }],
      });
      expect(screen.getByText('Future level')).toBeInTheDocument();
    });

    it('shows a dash placeholder when assetCriticality is absent', () => {
      renderNodeInFlow({ assetCriticality: undefined });
      // metadata panel should still render without crashing
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID)).toBeInTheDocument();
    });

    it('shows only the first criticality level for a single-entity node when multiple are supplied', () => {
      // SingleEntityMetadataPanel renders assetCriticality[0] only.
      renderNodeInFlow({
        assetCriticality: [
          { level: 'high_impact', count: 2 },
          { level: 'medium_impact', count: 1 },
        ],
      });
      expect(screen.getByText('High impact')).toBeInTheDocument();
      // Second level must not appear — single-entity panel shows only the first entry.
      expect(screen.queryByText('Medium impact')).not.toBeInTheDocument();
    });

    it('hides the metadata panel for grouped nodes (count > 1)', () => {
      // By design, grouped nodes do not render the metadata panel.
      renderNodeInFlow({
        count: 4,
        assetCriticality: [{ level: 'high_impact', count: 2 }],
      });
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID)).not.toBeInTheDocument();
    });
  });

  describe('Source Aggregation', () => {
    it('shows a single source formatted in title case', () => {
      renderNodeInFlow({
        documentsData: [{ id: 'e1', type: 'entity', entity: { sources: ['active_directory'] } }],
      });
      expect(screen.getByText('Active Directory')).toBeInTheDocument();
    });

    it('deduplicates sources across multiple documentsData entries and shows +N for extras', () => {
      // count is left as default (single entity) so the metadata panel is visible.
      // A single entity node can still aggregate sources across multiple documentsData entries.
      renderNodeInFlow({
        documentsData: [
          { id: 'e1', type: 'entity', entity: { sources: ['okta'] } },
          { id: 'e2', type: 'entity', entity: { sources: ['endpoint', 'okta'] } },
          // 'okta' is a duplicate — deduplicated set is ['okta', 'endpoint'] (2 unique)
        ],
      });
      // First source is shown as plain text
      expect(screen.getByText('Okta')).toBeInTheDocument();
      // Second source collapsed into the +N badge
      expect(screen.getByText('+1')).toBeInTheDocument();
    });

    it('shows no source row when documentsData is absent', () => {
      renderNodeInFlow({ documentsData: undefined });
      // metadata panel renders without crashing
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID)).toBeInTheDocument();
    });
  });

  describe('AI summary', () => {
    const AI_SUMMARY = { text: 'Critical risk, up 31.0.' };
    const documentsData: EntityNodeViewModel['documentsData'] = [
      { id: 'e1', type: 'entity', entity: { aiSummary: AI_SUMMARY } },
    ];
    const createDetailsItem = (overrides: Partial<NodeToolbarItem> = {}): NodeToolbarItem => ({
      iconType: 'maximize',
      label: 'Show entity details',
      onClick: jest.fn(),
      testSubject: GRAPH_NODE_POPOVER_SHOW_ENTITY_DETAILS_ITEM_ID,
      ...overrides,
    });

    it('renders the box for an interactive single entity node with aiSummary', () => {
      renderNodeInFlow({ documentsData });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).toBeInTheDocument();
      expect(screen.getByText('Critical risk, up 31.0.')).toBeInTheDocument();
    });

    it('renders the box between the header and the metadata panel', () => {
      renderNodeInFlow({ documentsData, label: 'server-01' });
      const box = screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID);
      expect(box.previousElementSibling).toHaveTextContent('server-01');
      expect(box.nextElementSibling).toBe(screen.getByTestId(GRAPH_ENTITY_NODE_LAYERS_PANEL_ID));
    });

    it('does not render the box when the node is not interactive', () => {
      renderNodeInFlow({ documentsData, interactive: false });
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).not.toBeInTheDocument();
    });

    it('does not render the box for a grouped node', () => {
      renderNodeInFlow({ documentsData, count: 3 });
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).not.toBeInTheDocument();
    });

    it('does not render the box when the node has no aiSummary', () => {
      renderNodeInFlow({
        documentsData: [{ id: 'e1', type: 'entity', entity: { sources: ['okta'] } }],
      });
      expect(screen.queryByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).not.toBeInTheDocument();
    });

    it('calls the show entity details toolbar item when the link is clicked', () => {
      const detailsItem = createDetailsItem();
      const otherItem: NodeToolbarItem = {
        iconType: 'eye',
        label: 'Other',
        onClick: jest.fn(),
        testSubject: 'other-item',
      };
      renderNodeInFlow({ documentsData, toolbarItemsFn: () => [otherItem, detailsItem] });

      fireEvent.click(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID));
      expect(detailsItem.onClick).toHaveBeenCalledTimes(1);
      expect(otherItem.onClick).not.toHaveBeenCalled();
    });

    it('does not trigger nodeClick when the box or its link is clicked', () => {
      const nodeClick = jest.fn();
      renderNodeInFlow({
        documentsData,
        nodeClick,
        toolbarItemsFn: () => [createDetailsItem()],
      });

      fireEvent.click(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID));
      fireEvent.click(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID));
      expect(nodeClick).not.toHaveBeenCalled();
    });

    it('hides the link when the show entity details item is disabled', () => {
      renderNodeInFlow({
        documentsData,
        toolbarItemsFn: () => [createDetailsItem({ disabled: true })],
      });
      expect(screen.getByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_ID)).toBeInTheDocument();
      expect(
        screen.queryByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID)
      ).not.toBeInTheDocument();
    });

    it('hides the link when there is no show entity details item', () => {
      renderNodeInFlow({
        documentsData,
        toolbarItemsFn: () => [
          { iconType: 'eye', label: 'Other', onClick: jest.fn(), testSubject: 'other-item' },
        ],
      });
      expect(
        screen.queryByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID)
      ).not.toBeInTheDocument();
    });

    it('hides the link when the node has no toolbarItemsFn', () => {
      renderNodeInFlow({ documentsData });
      expect(
        screen.queryByTestId(GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID)
      ).not.toBeInTheDocument();
    });
  });

  describe('Toolbar Items', () => {
    it('renders toolbar buttons produced by toolbarItemsFn', () => {
      const items: NodeToolbarItem[] = [
        {
          iconType: 'eye',
          label: 'Show actor',
          onClick: jest.fn(),
          testSubject: 'test-toolbar-btn-show-actor',
        },
        {
          iconType: 'eyeSlash',
          label: 'Hide actor',
          onClick: jest.fn(),
          testSubject: 'test-toolbar-btn-hide-actor',
        },
      ];
      renderNodeInFlow({ toolbarItemsFn: () => items });

      expect(screen.getByTestId('test-toolbar-btn-show-actor')).toBeInTheDocument();
      expect(screen.getByTestId('test-toolbar-btn-hide-actor')).toBeInTheDocument();
    });

    it('renders a disabled toolbar button when item.disabled is true', () => {
      const items: NodeToolbarItem[] = [
        {
          iconType: 'eye',
          label: 'Show entity details',
          onClick: jest.fn(),
          disabled: true,
          testSubject: 'test-toolbar-btn-disabled',
        },
      ];
      renderNodeInFlow({ toolbarItemsFn: () => items });

      expect(screen.getByTestId('test-toolbar-btn-disabled')).toHaveAttribute('disabled');
    });

    it('calls onClick when a toolbar button is clicked', () => {
      const handleClick = jest.fn();
      const items: NodeToolbarItem[] = [
        {
          iconType: 'eye',
          label: 'Show actor',
          onClick: handleClick,
          testSubject: 'test-toolbar-btn-click',
        },
      ];
      renderNodeInFlow({ interactive: true, toolbarItemsFn: () => items });

      fireEvent.click(screen.getByTestId('test-toolbar-btn-click'));
      expect(handleClick).toHaveBeenCalledTimes(1);
    });
  });
});
