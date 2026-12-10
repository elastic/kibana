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
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { DetectionsSection, summariseDetections } from './detections_section';
import { ObjectFlyoutContext } from './object_navigation';

jest.mock('../../data/sources/use_fetch_sources', () => ({
  useFetchSources: () => ({ data: [] }),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        capabilities: { nightshift: { manage: true } },
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
    },
  }),
}));
jest.mock('@kbn/nightshift-shared', () => ({
  ...jest.requireActual('@kbn/nightshift-shared'),
  getNightshiftCapabilities: () => ({ canManage: true }),
}));

const source = { id: 's1', title: 'Checkout logs', esql: 'FROM logs-*', enabled: true };
const stamp = '2026-12-01T00:00:00.000Z';
const logs = {
  last_seen: stamp,
  signals: [
    { type: 'logs', last_seen: stamp, datasets: [{ dataset: 'checkout', last_seen: stamp }] },
  ],
};
const traces = {
  last_seen: stamp,
  signals: [{ type: 'traces', last_seen: stamp, datasets: [{ dataset: 'apm', last_seen: stamp }] }],
};

describe('summariseDetections', () => {
  const sources = [source] as NightshiftSource[];

  it('counts the services a source reads, out of all of the team’s services', () => {
    const summary = summariseDetections(
      [{ name: 'a', seen: logs }, { name: 'b', seen: traces }, { name: 'c' }],
      sources
    );
    expect([summary.covered, summary.total, summary.withTelemetry]).toEqual([1, 3, 2]);
    expect(summary.uncovered).toBe(true);
    expect(summary.sources).toEqual([{ id: 's1', title: 'Checkout logs' }]);
  });

  it('has nothing to offer for a service with no telemetry', () => {
    const summary = summariseDetections([{ name: 'a' }], sources);
    expect(summary.withTelemetry).toBe(0);
    expect(summary.uncovered).toBe(false);
  });
});

describe('DetectionsSection suggested source', () => {
  it('offers one source for all the logs and opens it over the flyout, not on another page', () => {
    const openSource = jest.fn();
    render(
      <EuiProvider>
        <I18nProvider>
          <ObjectFlyoutContext.Provider value={{ open: jest.fn(), openSource }}>
            <DetectionsSection
              scope="team"
              label="Payments"
              services={[
                { name: 'a', seen: logs },
                { name: 'b', seen: logs },
              ]}
            />
          </ObjectFlyoutContext.Provider>
        </I18nProvider>
      </EuiProvider>
    );
    expect(screen.getByTestId('nightshiftDetectionsSuggested')).toHaveTextContent(
      'Suggested source: Payments logs'
    );
    fireEvent.click(screen.getByTestId('nightshiftDetectionsReviewSuggested'));
    expect(openSource).toHaveBeenCalledWith(
      expect.objectContaining({ esql: 'FROM logs-* | WHERE service.name IN ("a", "b")' })
    );
  });

  it('offers a service with an owner team the team source, and says what else it covers', () => {
    const openSource = jest.fn();
    render(
      <EuiProvider>
        <I18nProvider>
          <ObjectFlyoutContext.Provider value={{ open: jest.fn(), openSource }}>
            <DetectionsSection
              scope="service"
              services={[{ name: 'a', seen: logs }]}
              teamSource={{
                label: 'Payments',
                services: [
                  { name: 'a', seen: logs },
                  { name: 'b', seen: logs },
                ],
              }}
            />
          </ObjectFlyoutContext.Provider>
        </I18nProvider>
      </EuiProvider>
    );
    expect(screen.getByTestId('nightshiftDetectionsSuggested')).toHaveTextContent(
      'Suggested source: Payments logs'
    );
    expect(screen.getByTestId('nightshiftDetectionsTeamNote')).toHaveTextContent(
      'Covers a and 1 other Payments service'
    );
    fireEvent.click(screen.getByTestId('nightshiftDetectionsReviewSuggested'));
    expect(openSource).toHaveBeenCalledWith(
      expect.objectContaining({ esql: 'FROM logs-* | WHERE service.name IN ("a", "b")' })
    );
  });
});
