/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildKnowledgeGraph, teamNodeId } from './knowledge_graph';
import { RecordHeader } from './record_header';
import type { WikiPageSummary } from './types';

const acceptTeam = { mutate: jest.fn() };
const acceptService = { mutate: jest.fn() };
jest.mock('../../../data/ownership/use_ownership_api', () => ({
  useOwnershipApiActions: () => ({ acceptTeam, acceptService }),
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

const teams = [
  {
    slug: 'checkout',
    name: 'Checkout',
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [{ name: 'cart', status: 'confirmed' }],
  },
  {
    slug: 'elastic',
    name: 'Elasticsearch',
    status: 'suggested',
    aliases: [],
    history: [],
    services: [],
  },
] as Team[];
const pages = [
  {
    id: 'wiki_team_platform-sre',
    title: 'Platform SRE',
    entity_type: 'team',
    status: 'tentative',
    corroborations: 0,
    description: 'Platform SRE is reached in #platform-sre and looks after cart.',
    updated_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'wiki_runbook_cart',
    title: 'Cart runbook',
    entity_type: 'runbook',
    status: 'tentative',
    corroborations: 0,
    updated_at: '2026-12-01T00:00:00.000Z',
  },
] as WikiPageSummary[];
const graph = buildKnowledgeGraph({ teams, pages, serviceCounts: [{ service: 'cart', count: 1 }] });

const renderHeader = (id: string, canManage = true) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <RecordHeader graph={graph} node={graph.byId.get(id)!} canManage={canManage} />
      </I18nProvider>
    </EuiProvider>
  );

beforeEach(() => jest.clearAllMocks());

describe('RecordHeader', () => {
  it('accepted: a summary and "Open team →", with zero counts left out', () => {
    renderHeader(teamNodeId('checkout'));
    expect(screen.getByTestId('nightshiftKnowledgeRecord-accepted')).toHaveTextContent(
      'Owns 1 service'
    );
    expect(screen.getByTestId('nightshiftKnowledgeRecordOpen')).toHaveTextContent('Open team →');
    expect(screen.getByTestId('nightshiftKnowledgeRecordOpen')).toHaveAttribute(
      'href',
      '/app/nightshift/teams?team=checkout'
    );
    expect(screen.getByTestId('nightshiftKnowledgeRecord-accepted')).not.toHaveTextContent(/\b0\b/);
  });

  it('suggested: Accept and Review', () => {
    renderHeader(teamNodeId('elastic'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeRecordAccept'));
    expect(acceptTeam.mutate).toHaveBeenCalledWith({ id: 'elastic' });
    expect(screen.getByTestId('nightshiftKnowledgeRecordReview')).toHaveTextContent('Review →');
  });

  it('no record: no "Wiki only" badge and no Add to Teams (the record flyout opens instead)', () => {
    renderHeader(teamNodeId('platform-sre'));
    expect(screen.queryByText('Wiki only')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeRecordAdd')).not.toBeInTheDocument();
    expect(screen.queryByText('Add to Teams')).not.toBeInTheDocument();
  });
});
