/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildKnowledgeGraph, pageNodeId, serviceNodeId } from './knowledge_graph';
import { KnowledgeList } from './knowledge_list';
import type { WikiPageSummary } from './types';

const mockConfirmService = jest.fn();
jest.mock('../../../data/ownership/use_ownership', () => ({
  useOwnershipActions: () => ({
    confirmService: { mutate: mockConfirmService },
    updateTeam: { mutate: jest.fn() },
  }),
}));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
    },
  }),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

const teams: Team[] = [
  {
    slug: 'sre',
    name: 'SRE',
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [
      { name: 'shipping', status: 'confirmed' },
      { name: 'quote', status: 'suggested' },
    ],
  },
];

const page = (
  id: string,
  title: string,
  entityType: string,
  updated: string,
  status = 'tentative'
) =>
  ({
    id,
    title,
    entity_type: entityType,
    status,
    corroborations: 0,
    updated_at: updated,
    description: `About ${title.toLowerCase()}`,
  }) as WikiPageSummary;

const graph = buildKnowledgeGraph({
  teams,
  serviceCounts: [{ service: 'shipping', count: 2 }],
  pages: [
    page('wiki_alert_quote', 'Shipping quote failures', 'alert', '2026-12-01T00:00:00.000Z'),
    page(
      'wiki_runbook_restart',
      'Restart shipping pods',
      'runbook',
      '2026-12-05T00:00:00.000Z',
      'established'
    ),
  ],
});

describe('KnowledgeList', () => {
  it('lists entries newest first with type, confidence and related links, and opens them', () => {
    const onOpen = jest.fn();
    const nodes = graph.nodes.filter((node) => node.pageId !== undefined);
    wrap(<KnowledgeList graph={graph} nodes={nodes} onOpen={onOpen} />);

    const rows = within(screen.getByTestId('nightshiftKnowledgeList')).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('button')[0].textContent)).toEqual([
      'Restart shipping pods',
      'Shipping quote failures',
    ]);
    expect(within(rows[0]).getByText('Runbook')).toBeInTheDocument();
    expect(within(rows[0]).getByTestId('nightshiftKnowledgeConfidence')).toHaveTextContent('High');
    expect(within(rows[1]).getByTestId('nightshiftKnowledgeConfidence')).toHaveTextContent('Low');

    fireEvent.click(
      screen.getByTestId(`nightshiftKnowledgeListOpen-${pageNodeId('wiki_alert_quote')}`)
    );
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'Shipping quote failures' })
    );
    fireEvent.click(within(rows[1]).getByText('shipping'));
    expect(onOpen).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: serviceNodeId('shipping') })
    );
  });
});
