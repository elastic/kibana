/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { createFleetTestRendererMock } from '../../../../../mock';
import { useGetOutputs } from '../../../hooks';

import { AgentPolicyFormSystemMonitoringCheckbox } from './agent_policy_system_monitoring_field';

jest.mock('../../../hooks', () => {
  return {
    ...jest.requireActual('../../../hooks'),
    useGetOutputs: jest.fn(),
  };
});

const OTLP_HELP_TEXT =
  'This policy uses an OTLP output, so host metrics are collected with OpenTelemetry (beta). System logs are not collected.';

describe('AgentPolicyFormSystemMonitoringCheckbox', () => {
  beforeEach(() => {
    jest.mocked(useGetOutputs).mockReturnValue({
      data: {
        items: [
          { id: 'es-output', type: 'elasticsearch', is_default: true },
          { id: 'otlp-output', type: 'otlp', is_default: false },
        ],
      },
    } as any);
  });

  const render = (dataOutputId?: string | null) =>
    createFleetTestRendererMock().render(
      <AgentPolicyFormSystemMonitoringCheckbox
        withSysMonitoring={true}
        updateSysMonitoring={jest.fn()}
        dataOutputId={dataOutputId}
      />
    );

  it('does not show the OTLP hint with an Elasticsearch data output', () => {
    const result = render('es-output');

    expect(result.queryByText(OTLP_HELP_TEXT)).not.toBeInTheDocument();
  });

  it('does not show the OTLP hint when the default data output is Elasticsearch', () => {
    const result = render(undefined);

    expect(result.queryByText(OTLP_HELP_TEXT)).not.toBeInTheDocument();
  });

  it('shows the OTLP hint with an OTLP data output', () => {
    const result = render('otlp-output');

    expect(result.getByText(OTLP_HELP_TEXT)).toBeInTheDocument();
  });

  it('shows the OTLP hint when the default data output is OTLP', () => {
    jest.mocked(useGetOutputs).mockReturnValue({
      data: {
        items: [{ id: 'otlp-output', type: 'otlp', is_default: true }],
      },
    } as any);

    const result = render(null);

    expect(result.getByText(OTLP_HELP_TEXT)).toBeInTheDocument();
  });
});
