/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { createFleetTestRendererMock } from '../../../../../../mock';
import { useGetComponentTemplateQuery } from '../../../../hooks';
import { ExperimentalFeaturesService } from '../../../../services';
import { allowedExperimentalValues } from '../../../../../../../common/experimental_features';

import { PackagePolicyEditorDatastreamMappings } from './datastream_mappings';

const mockedUseGetComponentTemplateQuery = useGetComponentTemplateQuery as jest.MockedFunction<
  typeof useGetComponentTemplateQuery
>;

jest.mock('../../../../hooks', () => {
  return {
    ...jest.requireActual('../../../../hooks'),
    useGetComponentTemplateQuery: jest.fn(),
  };
});

const otelIntegrationPackageInfo = {
  name: 'nginx_otel_integration',
  version: '1.0.0',
  type: 'integration',
  policy_templates: [{ name: 'nginx', inputs: [{ type: 'otelcol', title: 'OTel' }] }],
  data_streams: [
    {
      type: 'logs',
      dataset: 'nginx.access',
      package: 'nginx_otel_integration',
      path: 'access',
      streams: [{ input: 'otelcol', vars: [] }],
    },
  ],
} as any;

const ecsIntegrationPackageInfo = {
  name: 'nginx',
  version: '1.0.0',
  type: 'integration',
  policy_templates: [{ name: 'nginx', inputs: [{ type: 'logfile', title: 'Logs' }] }],
  data_streams: [
    {
      type: 'logs',
      dataset: 'nginx.access',
      package: 'nginx',
      path: 'access',
      streams: [{ input: 'logfile', vars: [] }],
    },
  ],
} as any;

const otelInputPackageInfo = {
  name: 'nginx_otel_input',
  version: '1.0.0',
  type: 'input',
  policy_templates: [
    {
      name: 'nginxreceiver',
      type: 'metrics',
      input: 'otelcol',
      template_path: 'input.yml.hbs',
      vars: [],
    },
  ],
} as any;

describe('PackagePolicyEditorDatastreamMappings', () => {
  const render = (
    packageInfo: any,
    data_stream: { dataset: string; type: string },
    customDataset?: string,
    enableOtelIntegrations = true
  ) => {
    const renderer = createFleetTestRendererMock();
    // the renderer sets the default experimental features, so override them after creating it
    ExperimentalFeaturesService.init({ ...allowedExperimentalValues, enableOtelIntegrations });
    return renderer.render(
      <PackagePolicyEditorDatastreamMappings
        packageInfo={packageInfo}
        packageInputStream={{ data_stream }}
        customDataset={customDataset}
      />
    );
  };

  beforeEach(() => {
    ExperimentalFeaturesService.init({
      ...allowedExperimentalValues,
      enableOtelIntegrations: true,
    });
    mockedUseGetComponentTemplateQuery.mockReset();
    mockedUseGetComponentTemplateQuery.mockReturnValue({
      isLoading: false,
      data: { name: 'exists' },
    } as any);
  });

  it('shows the .otel component templates of an OTel data stream', () => {
    const result = render(otelIntegrationPackageInfo, { dataset: 'nginx.access', type: 'logs' });

    expect(mockedUseGetComponentTemplateQuery).toHaveBeenCalledWith(
      'logs-nginx.access.otel@custom'
    );
    expect(result.getByText('logs-nginx.access.otel@package')).toBeInTheDocument();
    expect(result.getByText('logs-nginx.access.otel@custom')).toBeInTheDocument();
    expect(result.queryByText('logs-nginx.access@package')).toBeNull();
  });

  it('shows the unsuffixed component templates of an ECS data stream with the same dataset', () => {
    const result = render(ecsIntegrationPackageInfo, { dataset: 'nginx.access', type: 'logs' });

    expect(mockedUseGetComponentTemplateQuery).toHaveBeenCalledWith('logs-nginx.access@custom');
    expect(result.getByText('logs-nginx.access@package')).toBeInTheDocument();
    expect(result.queryByText('logs-nginx.access.otel@package')).toBeNull();
  });

  it('shows the .otel component templates of the custom dataset of an OTel input package', () => {
    const result = render(
      otelInputPackageInfo,
      { dataset: 'ignored', type: 'metrics' },
      'my.nginx'
    );

    expect(mockedUseGetComponentTemplateQuery).toHaveBeenCalledWith('metrics-my.nginx.otel@custom');
    expect(result.getByText('metrics-my.nginx.otel@package')).toBeInTheDocument();
  });

  it('shows the unsuffixed names when OTel integrations are disabled', () => {
    const result = render(
      otelIntegrationPackageInfo,
      { dataset: 'nginx.access', type: 'logs' },
      undefined,
      false
    );

    expect(result.getByText('logs-nginx.access@package')).toBeInTheDocument();
    expect(result.queryByText('logs-nginx.access.otel@package')).toBeNull();
  });
});
