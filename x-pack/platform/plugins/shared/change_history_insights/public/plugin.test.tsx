/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { ObjectInsightsResponse } from '../common';
import { ChangeHistoryInsightsPublicPlugin } from './plugin';

const insights: ObjectInsightsResponse = {
  providerId: 'alerting-v2-rule',
  objectId: 'rule-1',
  objectTitle: 'CPU usage rule',
  metricDefinitions: [],
  versions: [],
  hasMore: false,
};

describe('ChangeHistoryInsightsPublicPlugin', () => {
  it('registers no apps during setup', () => {
    const coreSetup = coreMock.createSetup();

    expect(new ChangeHistoryInsightsPublicPlugin().setup(coreSetup, {})).toEqual({});
    expect(coreSetup.application.register).not.toHaveBeenCalled();
  });

  describe('start contract', () => {
    const coreStart = coreMock.createStart();
    const contract = new ChangeHistoryInsightsPublicPlugin().start(coreStart, {});
    const { ChangeHistoryInsights, getInsights } = contract;

    it('exposes only the embeddable component and the insights fetcher', () => {
      expect(Object.keys(contract).sort()).toEqual(['ChangeHistoryInsights', 'getInsights']);
    });

    beforeEach(() => {
      coreStart.http.get.mockReset();
      coreStart.http.get.mockResolvedValue(insights);
    });

    it('fetches insights through core http', async () => {
      await expect(
        getInsights({ providerId: 'alerting-v2-rule', objectId: 'rule-1' })
      ).resolves.toBe(insights);
      expect(coreStart.http.get).toHaveBeenCalledWith(
        '/internal/change_history_insights/providers/alerting-v2-rule/objects/rule-1',
        { query: { limit: undefined }, signal: undefined }
      );
    });

    it('renders the lazy component with http pre-bound', async () => {
      render(<ChangeHistoryInsights providerId="alerting-v2-rule" objectId="rule-1" />);

      expect(await screen.findByText('CPU usage rule')).toBeInTheDocument();
      expect(coreStart.http.get).toHaveBeenCalledTimes(1);
    });

    it('renders preloaded data without fetching', async () => {
      render(<ChangeHistoryInsights data={{ ...insights, objectTitle: 'Preloaded rule' }} />);

      expect(await screen.findByText('Preloaded rule')).toBeInTheDocument();
      expect(coreStart.http.get).not.toHaveBeenCalled();
    });
  });
});
