/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';

import { createIntegrationsTestRendererMock } from '../../../../../../../mock';
import type { PackageInfo } from '../../../../../types';

import { Details } from './details';

const mockUseGetCategoriesQuery = jest.fn();

jest.mock('../../../../../hooks', () => {
  const overrides: Record<string, unknown> = {
    useAuthz: jest.fn().mockReturnValue({ fleet: { readSettings: false } }),
    useConfig: jest.fn().mockReturnValue({}),
    useGetSettingsQuery: jest.fn().mockReturnValue({ data: undefined }),
    useGetPackageDependencies: jest.fn().mockReturnValue({ data: undefined }),
    useGetCategoriesQuery: (query?: unknown) => mockUseGetCategoriesQuery(query),
  };
  // Resolve the actual module lazily: spreading it here can capture a partially loaded module
  return new Proxy(
    {},
    {
      get: (_, key: string) =>
        key in overrides ? overrides[key] : jest.requireActual('../../../../../hooks')[key],
    }
  );
});

jest.mock('../hooks', () => ({
  useChangelog: jest.fn().mockReturnValue({ changelog: [], isLoading: false, error: undefined }),
}));

describe('Details', () => {
  const packageInfo = {
    name: 'prerelease_only',
    title: 'Prerelease only',
    version: '0.1.0-beta1',
    categories: ['prerelease_category'],
    assets: {},
    owner: { type: 'elastic' },
  } as unknown as PackageInfo;

  beforeEach(() => {
    mockUseGetCategoriesQuery.mockReset();
    // Like the API: categories that only contain prerelease packages are listed only with prerelease: true
    mockUseGetCategoriesQuery.mockImplementation((query?: { prerelease?: boolean }) => ({
      isLoading: false,
      data: {
        items: [
          ...(query?.prerelease
            ? [{ id: 'prerelease_category', title: 'Prerelease category', count: 1 }]
            : []),
          { id: 'other', title: 'Other', count: 3 },
        ],
      },
    }));
  });

  it('requests prerelease categories and shows the category title of the package', () => {
    createIntegrationsTestRendererMock().render(<Details packageInfo={packageInfo} />);

    expect(mockUseGetCategoriesQuery).toHaveBeenCalledWith({ prerelease: true });
    expect(screen.getByText('Prerelease category')).toBeInTheDocument();
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
  });
});
