/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { DataTableRecord } from '@kbn/discover-utils';
import { OsqueryRenderer } from './renderer';
import { AlertDataContext } from '../../../../../flyout_v2/document/tools/investigation_guide/components/investigation_guide_view';
import { useUpsellingMessage } from '../../../../hooks/use_upselling';

jest.mock('../../../../hooks/use_upselling', () => ({
  useUpsellingMessage: jest.fn(),
}));

jest.mock('../../../../lib/kibana', () => ({
  useKibana: () => ({ services: { osquery: {} } }),
}));

jest.mock('../../../../../detections/components/osquery/osquery_flyout', () => ({
  OsqueryFlyout: ({ agentId }: { agentId?: string }) => (
    <div data-test-subj="osqueryFlyoutMock">{`osquery-mock-${agentId}`}</div>
  ),
}));

const mockUseUpsellingMessage = useUpsellingMessage as jest.Mock;

const configuration = {
  query: 'select * from os_version;',
  ecs_mapping: {},
  test: [] as [],
};

const createHit = (flattened: Record<string, unknown>): DataTableRecord =>
  ({
    id: 'alert-1',
    raw: { _id: 'alert-1', _index: '.alerts-security.alerts-default', _source: {} },
    flattened,
    isAnchor: false,
  }) as DataTableRecord;

const renderWithHit = (hit: DataTableRecord) =>
  render(
    <AlertDataContext.Provider value={hit}>
      <OsqueryRenderer configuration={configuration} />
    </AlertDataContext.Provider>
  );

describe('OsqueryRenderer', () => {
  beforeEach(() => {
    mockUseUpsellingMessage.mockReturnValue(undefined);
  });

  it('should open the Osquery flyout for the alert agent on Elastic Agent hosts', () => {
    renderWithHit(createHit({ 'agent.id': 'elastic-agent-id', 'agent.type': 'endpoint' }));

    const button = screen.getByRole('button', { name: 'Run Osquery' });
    expect(button).toBeEnabled();

    fireEvent.click(button);

    expect(screen.getByText('osquery-mock-elastic-agent-id')).toBeInTheDocument();
  });

  it.each(['sentinel_one', 'crowdstrike', 'microsoft_defender_endpoint'])(
    'should disable the button and explain why for third-party EDR (%s) alerts',
    async (eventModule) => {
      renderWithHit(
        createHit({
          'agent.id': 'integration-agent-id',
          'agent.type': 'filebeat',
          'event.module': eventModule,
        })
      );

      const button = screen.getByRole('button', { name: 'Run Osquery' });
      expect(button).toBeDisabled();

      fireEvent.click(button);
      expect(screen.queryByTestId('osqueryFlyoutMock')).not.toBeInTheDocument();

      fireEvent.mouseOver(button.parentElement as HTMLElement);
      expect(
        await screen.findByText('Osquery is not available for third-party integrations')
      ).toBeInTheDocument();
    }
  );

  it('should keep the upselling message when interactions are not available', async () => {
    mockUseUpsellingMessage.mockReturnValue('Upgrade to use interactions');

    renderWithHit(createHit({ 'agent.id': 'elastic-agent-id', 'agent.type': 'endpoint' }));

    const button = screen.getByRole('button', { name: 'Run Osquery' });
    expect(button).toBeDisabled();

    fireEvent.mouseOver(button.parentElement as HTMLElement);
    expect(await screen.findByText('Upgrade to use interactions')).toBeInTheDocument();
  });
});
