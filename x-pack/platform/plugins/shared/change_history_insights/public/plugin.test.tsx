/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core/public';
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
  it('registers the explorer app under management, reachable only by URL', () => {
    const coreSetup = coreMock.createSetup();

    new ChangeHistoryInsightsPublicPlugin().setup(coreSetup, {});

    expect(coreSetup.application.register).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'changeHistoryInsights',
        title: 'Change History Insights',
        category: DEFAULT_APP_CATEGORIES.management,
        visibleIn: [],
      })
    );
  });

  describe('start contract', () => {
    const coreStart = coreMock.createStart();
    const { ChangeHistoryInsights, getInsights } = new ChangeHistoryInsightsPublicPlugin().start(
      coreStart,
      {}
    );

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
