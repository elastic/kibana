/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { createFleetTestRendererMock } from '../../../../../mock';
import { useGetDeprecatedILMCheckQuery } from '../../../../../hooks/use_request/data_stream';

import { DataStreamListPage } from '.';

jest.mock('../../../hooks', () => ({
  ...jest.requireActual('../../../hooks'),
  useBreadcrumbs: jest.fn(),
  useGetDataStreams: jest.fn().mockReturnValue({
    isLoading: false,
    data: { data_streams: [] },
    resendRequest: jest.fn(),
  }),
}));

jest.mock('../../../../../hooks/use_request/data_stream', () => ({
  ...jest.requireActual('../../../../../hooks/use_request/data_stream'),
  useGetDeprecatedILMCheckQuery: jest.fn(),
}));

const mockUseGetDeprecatedILMCheckQuery = useGetDeprecatedILMCheckQuery as jest.Mock;

describe('DataStreamListPage', () => {
  it('links the deprecated ILM callout to the customize built-in policies docs', () => {
    mockUseGetDeprecatedILMCheckQuery.mockReturnValue({
      data: {
        deprecatedILMPolicies: [{ policyName: 'logs', version: 1, componentTemplates: [] }],
      },
    });

    const renderer = createFleetTestRendererMock();
    const { getByTestId } = renderer.render(<DataStreamListPage />);

    const expectedHref =
      renderer.startServices.docLinks.links.elasticsearch.ilmCustomizeBuiltInPolicies;
    expect(expectedHref).toBeTruthy();
    expect(getByTestId('deprecatedILMCallout').querySelector('a')).toHaveAttribute(
      'href',
      expectedHref
    );
  });
});
