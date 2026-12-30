/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiIcon } from '@elastic/eui';
import { docLinksServiceMock, httpServiceMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { ConnectorTypeIcon } from './connector_type_icon';
import { transformSpecToActionTypeModel } from '../utils/action_type_model_utils';

// Kibana's EUI test build stubs icons with spans.
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  EuiIcon: jest.requireActual('@elastic/eui/lib/components/icon/icon').EuiIcon,
}));

jest.mock('@kbn/connector-specs/icons', () => ({
  ConnectorIconsMap: new Map([['.in-tree', () => <svg data-test-subj="in-tree-icon" />]]),
}));

const catalogOnlyId = '.catalog-only';
const relativeUrl = '/internal/actions/connector_types/.catalog-only/icon';
const catalogUrl = `/base/s/my-space${relativeUrl}?elasticInternalOrigin=true`;
const http = httpServiceMock.createStartContract({ basePath: '/base/s/my-space' });
const actionTypeRegistry = {
  has: (id: string) => id === '.classic' || id === '.in-tree',
  get: () => ({ iconClass: 'logoSlack' }),
};

const renderWithKibana = (icon: React.ReactElement) =>
  render(icon, {
    wrapper: ({ children }) => (
      <KibanaContextProvider services={{ http }}>{children}</KibanaContextProvider>
    ),
  });

beforeEach(() => {
  jest.requireActual('@elastic/eui/lib/components/icon/icon').clearIconComponentCache();
});

describe('ConnectorTypeIcon', () => {
  it('uses the base path from each instance’s Kibana context', () => {
    const otherHttp = httpServiceMock.createStartContract({ basePath: '/other' });
    render(
      <>
        <KibanaContextProvider services={{ http }}>
          <ConnectorTypeIcon actionTypeId={catalogOnlyId} data-test-subj="first" />
        </KibanaContextProvider>
        <KibanaContextProvider services={{ http: otherHttp }}>
          <ConnectorTypeIcon actionTypeId={catalogOnlyId} data-test-subj="second" />
        </KibanaContextProvider>
      </>
    );

    expect(screen.getByTestId('first')).toHaveAttribute('src', catalogUrl);
    expect(screen.getByTestId('second')).toHaveAttribute(
      'src',
      `/other${relativeUrl}?elasticInternalOrigin=true`
    );
  });

  it('uses the internal route for a catalog-only ID and shows plugs if the image returns 404', async () => {
    renderWithKibana(
      <ConnectorTypeIcon actionTypeId={catalogOnlyId} size="xl" data-test-subj="icon" />
    );

    const image = screen.getByTestId('icon');
    expect(image.tagName).toBe('IMG');
    expect(image).toHaveAttribute('src', catalogUrl);

    fireEvent.error(image);

    await waitFor(() =>
      expect(screen.getByTestId('icon')).toHaveAttribute('data-icon-type', 'plugs')
    );
  });

  it('falls back to the in-tree icon when the explicit URL fails', () => {
    renderWithKibana(
      <ConnectorTypeIcon
        actionTypeRegistry={actionTypeRegistry}
        actionTypeId=".in-tree"
        iconUrl="/internal/actions/connector_types/.in-tree/icon"
        data-test-subj="icon"
      />
    );

    const image = screen.getByTestId('icon');
    expect(image).toHaveAttribute(
      'src',
      '/base/s/my-space/internal/actions/connector_types/.in-tree/icon?elasticInternalOrigin=true'
    );
    fireEvent.error(image);

    expect(screen.getByTestId('in-tree-icon')).toBeInTheDocument();
  });

  it('uses the classic icon after an explicit URL fails when no in-tree icon exists', async () => {
    renderWithKibana(
      <ConnectorTypeIcon
        actionTypeRegistry={actionTypeRegistry}
        actionTypeId=".classic"
        iconUrl="/custom.svg"
        data-test-subj="icon"
      />
    );

    fireEvent.error(screen.getByTestId('icon'));

    await waitFor(() =>
      expect(screen.getByTestId('icon')).toHaveAttribute('data-icon-type', 'logoSlack')
    );
  });

  it('does not retry the catalog route when the explicit URL was the same route', async () => {
    renderWithKibana(
      <ConnectorTypeIcon actionTypeId={catalogOnlyId} iconUrl={relativeUrl} data-test-subj="icon" />
    );

    expect(screen.getByTestId('icon')).toHaveAttribute('src', catalogUrl);
    fireEvent.error(screen.getByTestId('icon'));
    await waitFor(() =>
      expect(screen.getByTestId('icon')).toHaveAttribute('data-icon-type', 'plugs')
    );
  });

  it('shows plugs after both the explicit image and the catalog route fail', async () => {
    renderWithKibana(
      <ConnectorTypeIcon actionTypeId={catalogOnlyId} iconUrl="/custom.svg" data-test-subj="icon" />
    );

    expect(screen.getByTestId('icon')).toHaveAttribute('src', '/base/s/my-space/custom.svg');
    fireEvent.error(screen.getByTestId('icon'));
    expect(screen.getByTestId('icon')).toHaveAttribute('src', catalogUrl);
    fireEvent.error(screen.getByTestId('icon'));
    await waitFor(() =>
      expect(screen.getByTestId('icon')).toHaveAttribute('data-icon-type', 'plugs')
    );
  });

  it.each([
    { source: 'no metadata icon', metadata: {} },
    { source: 'the catalog URL in metadata', metadata: { icon: relativeUrl } },
    { source: 'a different metadata URL', metadata: { icon: '/other.svg' } },
    { source: 'an EUI name in the response', metadata: { icon: 'logoSlack' } },
  ])(
    'loads the catalog image by ID and handles a failed request with $source',
    async ({ metadata }) => {
      const { iconClass } = transformSpecToActionTypeModel(
        {
          metadata: {
            id: catalogOnlyId,
            displayName: 'Catalog connector',
            description: 'A catalog connector',
            minimumLicense: 'basic',
            supportedFeatureIds: ['alerting'],
            ...metadata,
          },
          schema: {},
          isTestable: false,
        },
        docLinksServiceMock.createStartContract()
      );
      renderWithKibana(
        <EuiIcon type={iconClass} size="xl" data-test-subj="icon" aria-hidden={true} />
      );

      const icon = screen.getByTestId('icon');
      expect(icon).toHaveAttribute('src', catalogUrl);
      fireEvent.error(icon);

      await waitFor(() => expect(screen.getByTestId('icon').tagName).toBe('svg'));
    }
  );
});
