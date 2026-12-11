/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { SemanticCatalogDetails } from './semantic_catalog_details';

const mockFind = jest.fn();
const mockGetClient = jest.fn().mockResolvedValue({ findSemanticDefinitions: mockFind });
jest.mock('../../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ dependencies: { start: { fieldsMetadata: { getClient: mockGetClient } } } }),
}));

describe('SemanticCatalogDetails', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows registry provenance and entity usage for namespaced fields', async () => {
    mockFind.mockResolvedValue({
      definitions: [
        {
          registryId: 'otel',
          schemaUrl: 'https://example.invalid',
          name: 'service.name',
          kind: 'attribute',
          definition: { brief: 'Service name', stability: 'stable' },
          usages: [{ kind: 'entities', name: 'service', role: 'identity' }],
        },
      ],
    });
    render(<SemanticCatalogDetails fieldName="resource.attributes.service.name" />);
    expect(await screen.findByText('Service name')).toBeInTheDocument();
    expect(screen.getByText('otel: service.name')).toBeInTheDocument();
    expect(screen.getByText('Used by: entities: service (identity)')).toBeInTheDocument();
    expect(mockFind).toHaveBeenCalledWith(['resource.attributes.service.name', 'service.name']);
  });

  it('shows an error when the catalog cannot be loaded', async () => {
    mockFind.mockRejectedValue(new Error('unavailable'));
    render(<SemanticCatalogDetails fieldName="service.name" />);
    expect(await screen.findByText('Unable to load semantic catalog details')).toBeInTheDocument();
  });
});
