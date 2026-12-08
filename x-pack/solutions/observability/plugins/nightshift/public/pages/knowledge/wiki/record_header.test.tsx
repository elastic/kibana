/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildKnowledgeGraph, teamNodeId, serviceNodeId } from './knowledge_graph';
import { RecordHeader, prefillFromEntry } from './record_header';
import type { WikiPageSummary } from './types';

const createTeam = { mutateAsync: jest.fn().mockResolvedValue({}), isLoading: false };
const createService = { mutateAsync: jest.fn().mockResolvedValue({}), isLoading: false };
const acceptTeam = { mutate: jest.fn() };
const acceptService = { mutate: jest.fn() };
jest.mock('../../../data/ownership/use_ownership_api', () => ({
  useOwnershipApiActions: () => ({ createTeam, createService, acceptTeam, acceptService }),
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

  it('no record: "Wiki only" and Add to Teams, with a form filled from the entry', async () => {
    renderHeader(teamNodeId('platform-sre'));
    expect(screen.getByText('Wiki only')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeRecordAdd'));
    expect(screen.getByTestId('nightshiftKnowledgeAddRecord-name')).toHaveValue('Platform SRE');
    expect(screen.getByTestId('nightshiftKnowledgeAddRecord-slack')).toHaveValue('#platform-sre');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeAddRecordSave'));
    await waitFor(() =>
      expect(createTeam.mutateAsync).toHaveBeenCalledWith({
        name: 'Platform SRE',
        slack_channel: '#platform-sre',
      })
    );
  });

  it('hides the buttons for people who cannot manage', () => {
    renderHeader(teamNodeId('platform-sre'), false);
    expect(screen.queryByTestId('nightshiftKnowledgeRecordAdd')).not.toBeInTheDocument();
  });

  it('a service nobody recorded offers Add to Services, prefilled with its name', () => {
    expect(graph.byId.get(serviceNodeId('cart'))?.record).toBe('accepted');
    const prefill = prefillFromEntry(graph, {
      ...graph.byId.get(serviceNodeId('cart'))!,
      record: 'none',
    });
    expect(prefill.telemetryNames).toBe('cart');
    expect(prefill.name).toBe('cart');
  });
});
