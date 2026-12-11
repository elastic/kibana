/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { I18nProvider } from '@kbn/i18n-react';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import { RulePresetsPanel } from './rule_presets_panel';

const mockListRuleTemplates = jest.fn();

jest.mock('@kbn/core-di-browser', () => ({
  useService: () => ({
    listRuleTemplates: mockListRuleTemplates,
  }),
  CoreStart: (key: string) => key,
}));

const MOCK_TEMPLATES: RuleTemplateResponse[] = [
  {
    id: 'apm-latency',
    engine: 'v2',
    rule: {
      kind: 'alert',
      enabled: true,
      metadata: {
        name: 'APM latency threshold',
        description: 'Transactions are taking longer than they should.',
        tags: ['apm', 'latency', 'otel'],
        builder: { type: 'threshold' },
      },
      time_field: '@timestamp',
      schedule: { every: '1m', lookback: '5m' },
      query: {
        base: 'SET unmapped_fields = "nullify";\nFROM custom-apm-metrics-*, traces-*.otel-*\n| STATS p95 = PERCENTILE(duration, 95)',
        breach: { segment: 'WHERE p95 > 1000' },
      },
    },
  },
  {
    id: 'apm-error-count',
    engine: 'v2',
    rule: {
      kind: 'alert',
      enabled: true,
      metadata: {
        name: 'APM error count threshold',
        description: 'A service is reporting more errors than usual.',
        tags: ['apm', 'errors', 'otel'],
        builder: { type: 'threshold' },
      },
      time_field: '@timestamp',
      schedule: { every: '1m', lookback: '5m' },
      query: {
        base: 'SET unmapped_fields = "nullify";\nFROM logs-apm*, logs-*.otel-*\n| STATS errors = COUNT(*)',
        breach: { segment: 'WHERE errors > 25' },
      },
    },
  },
];

describe('RulePresetsPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockListRuleTemplates.mockResolvedValue({
      items: MOCK_TEMPLATES,
      total: MOCK_TEMPLATES.length,
      page: 1,
      per_page: 100,
    });
  });

  const renderPanel = (onSelectPreset = jest.fn()) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <RulePresetsPanel onSelectPreset={onSelectPreset} />
        </I18nProvider>
      </QueryClientProvider>
    );
    return onSelectPreset;
  };

  it('fetches and renders templates from the server API with resolved index patterns', async () => {
    renderPanel();

    expect(await screen.findByTestId('rulePresetCard-apm-latency')).toBeInTheDocument();
    expect(screen.getByTestId('rulePresetCard-apm-error-count')).toBeInTheDocument();
    expect(screen.getByText('custom-apm-metrics-*, traces-*.otel-*')).toBeInTheDocument();
  });

  it('filters by search across name, description, tags and resolved index pattern', async () => {
    renderPanel();
    await screen.findByTestId('rulePresetCard-apm-latency');

    fireEvent.change(screen.getByTestId('rulePresetsSearch'), {
      target: { value: 'custom-apm-metrics' },
    });

    expect(screen.getByTestId('rulePresetCard-apm-latency')).toBeInTheDocument();
    expect(screen.queryByTestId('rulePresetCard-apm-error-count')).not.toBeInTheDocument();
  });

  it('shows an empty state when nothing matches', async () => {
    renderPanel();
    await screen.findByTestId('rulePresetCard-apm-latency');

    fireEvent.change(screen.getByTestId('rulePresetsSearch'), { target: { value: 'zzzz' } });

    expect(screen.getByTestId('rulePresetsNoResults')).toBeInTheDocument();
  });

  it('selects a template', async () => {
    const onSelectPreset = renderPanel();
    const card = await screen.findByTestId('rulePresetCard-apm-error-count');

    fireEvent.click(card);

    expect(onSelectPreset).toHaveBeenCalledWith(MOCK_TEMPLATES[1]);
  });
});
