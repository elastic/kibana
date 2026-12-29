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
import { docLinksServiceMock } from '@kbn/core/public/mocks';
import { ConnectorTypeIcon } from './connector_type_icon';
import type { ConnectorTypeIconServices } from '../utils/resolve_connector_type_icon';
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
const services: ConnectorTypeIconServices = {
  basePath: { prepend: (path) => `/base/s/my-space${path}` },
  actionTypeRegistry: {
    has: (id) => id === '.classic' || id === '.in-tree',
    get: () => ({ iconClass: 'logoSlack' }),
  },
};

beforeEach(() => {
  jest.requireActual('@elastic/eui/lib/components/icon/icon').clearIconComponentCache();
});

describe('ConnectorTypeIcon', () => {
  it('uses the base path supplied to each instance of the same connector', () => {
    const otherServices = {
      ...services,
      basePath: { prepend: (path: string) => `/other${path}` },
    };
    render(
      <>
        <ConnectorTypeIcon
          services={services}
          actionTypeId={catalogOnlyId}
          data-test-subj="first"
        />
        <ConnectorTypeIcon
          services={otherServices}
          actionTypeId={catalogOnlyId}
          data-test-subj="second"
        />
      </>
    );

    expect(screen.getByTestId('first')).toHaveAttribute('src', catalogUrl);
    expect(screen.getByTestId('second')).toHaveAttribute(
      'src',
      `/other${relativeUrl}?elasticInternalOrigin=true`
    );
  });

  it('uses the internal route for a catalog-only ID and shows plugs if the image returns 404', async () => {
    render(
      <ConnectorTypeIcon
        services={services}
        actionTypeId={catalogOnlyId}
        size="xl"
        data-test-subj="icon"
      />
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
    render(
      <ConnectorTypeIcon
        services={services}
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
    render(
      <ConnectorTypeIcon
        services={services}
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

  it('retries the image when the connector changes', async () => {
    const { rerender } = render(
      <ConnectorTypeIcon
        services={services}
        actionTypeId={catalogOnlyId}
        iconUrl={relativeUrl}
        data-test-subj="icon"
      />
    );

    fireEvent.error(screen.getByTestId('icon'));
    await waitFor(() =>
      expect(screen.getByTestId('icon')).toHaveAttribute('data-icon-type', 'plugs')
    );

    rerender(
      <ConnectorTypeIcon
        services={services}
        actionTypeId=".another"
        iconUrl="/custom.svg"
        data-test-subj="icon"
      />
    );
    expect(screen.getByTestId('icon')).toHaveAttribute('src', '/base/s/my-space/custom.svg');
  });

  it.each([
    { source: 'the connector ID alone', metadata: {} },
    { source: 'an explicit icon URL', metadata: { icon: relativeUrl } },
  ])(
    'handles a failed catalog image in the action type model using $source',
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
        docLinksServiceMock.createStartContract(),
        undefined,
        services
      );
      render(<EuiIcon type={iconClass} size="xl" data-test-subj="icon" aria-hidden={true} />);

      const icon = screen.getByTestId('icon');
      expect(icon).toHaveAttribute('src', catalogUrl);
      fireEvent.error(icon);

      await waitFor(() => expect(screen.getByTestId('icon').tagName).toBe('svg'));
    }
  );
});
