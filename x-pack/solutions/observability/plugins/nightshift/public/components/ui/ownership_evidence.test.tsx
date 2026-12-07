/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import React from 'react';
import { SuggestedBadge, buildOwnershipEvidence } from './ownership_evidence';
import { useTeams } from '../../data/ownership/use_ownership';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';

jest.mock('../../data/ownership/use_ownership');
jest.mock('../../data/investigations/use_fetch_investigation_services');

const cloud: Team = {
  slug: 'cloud',
  name: 'Cloud',
  status: 'suggested',
  source: 'PagerDuty',
  aliases: ['PagerDuty: Cloud'],
  services: [{ name: 'allocator', status: 'suggested', source: 'PagerDuty' }],
  history: [{ at: '2026-11-01T00:00:00Z', by: 'nightshift', change: 'Suggested allocator' }],
};
const sre: Team = {
  slug: 'sre',
  name: 'SRE',
  status: 'confirmed',
  aliases: [],
  services: [{ name: 'allocator', status: 'suggested' }],
  history: [],
};

describe('buildOwnershipEvidence', () => {
  it('lists the source, aliases, investigations, history and competing owners', () => {
    const texts = buildOwnershipEvidence({
      team: cloud,
      service: 'allocator',
      teams: [cloud, sre],
      investigationCount: 3,
    }).map((item) => item.key);

    expect(texts).toEqual([
      'source',
      'alias-PagerDuty: Cloud',
      'investigations',
      'others',
      'history-2026-11-01T00:00:00Z-Suggested allocator',
    ]);
  });

  it('marks another team claiming the service as a caution', () => {
    const others = buildOwnershipEvidence({
      team: cloud,
      service: 'allocator',
      teams: [cloud, sre],
    }).filter((item) => item.caution);

    expect(others).toHaveLength(1);
  });
});

describe('SuggestedBadge', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (useTeams as jest.Mock).mockReturnValue({ data: { teams: [cloud, sre] } });
    (useFetchInvestigationServices as jest.Mock).mockReturnValue({
      services: [{ service: 'allocator', count: 3 }],
      isLoading: false,
    });
  });
  afterEach(() => jest.useRealTimers());

  it('shows the evidence on hover and hides it after the pointer leaves', () => {
    render(
      <EuiProvider>
        <I18nProvider>
          <SuggestedBadge team="cloud" service="allocator" />
        </I18nProvider>
      </EuiProvider>
    );

    fireEvent.mouseEnter(screen.getByTestId('nightshiftOwnershipEvidenceAnchor'));
    expect(screen.getByText('Why Cloud?')).toBeInTheDocument();
    expect(screen.getByText('From PagerDuty')).toBeInTheDocument();
    expect(screen.getByText('Also linked to SRE')).toBeInTheDocument();

    fireEvent.mouseLeave(screen.getByTestId('nightshiftOwnershipEvidenceAnchor'));
    act(() => {
      jest.advanceTimersByTime(200);
    });
    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(screen.queryByText('Why Cloud?')).not.toBeInTheDocument();
  });
});
