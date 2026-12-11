/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { ConnectorTypeIcon } from './connector_type_icon';

const mockGetConnectorTypeIcon = jest.fn();

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      plugins: { triggersActionsUi: { getConnectorTypeIcon: mockGetConnectorTypeIcon } },
    },
  }),
}));

const renderIcon = (props: React.ComponentProps<typeof ConnectorTypeIcon>) =>
  render(
    <EuiProvider>
      <ConnectorTypeIcon {...props} />
    </EuiProvider>
  );

describe('ConnectorTypeIcon', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetConnectorTypeIcon.mockReturnValue('plugs');
  });

  it('asks triggersActionsUi for the icon of the connector type and the spec icon', () => {
    renderIcon({ actionTypeId: '.catalog-only', icon: '/internal/actions/icons/catalog-only' });

    expect(mockGetConnectorTypeIcon).toHaveBeenCalledWith(
      '.catalog-only',
      '/internal/actions/icons/catalog-only'
    );
  });

  it('passes an undefined spec icon when the connector has none', () => {
    renderIcon({ actionTypeId: '.slack2' });

    expect(mockGetConnectorTypeIcon).toHaveBeenCalledWith('.slack2', undefined);
  });

  it('renders an EUI glyph icon', () => {
    mockGetConnectorTypeIcon.mockReturnValue('key');

    const { container } = renderIcon({ actionTypeId: '.catalog-only', icon: 'key' });

    expect(container.querySelector('[data-euiicon-type="key"]')).toBeInTheDocument();
  });

  it('renders a URL icon as the icon type', () => {
    mockGetConnectorTypeIcon.mockReturnValue('/base/internal/actions/icons/catalog-only');

    const { container } = renderIcon({
      actionTypeId: '.catalog-only',
      icon: '/internal/actions/icons/catalog-only',
    });

    expect(
      container.querySelector('[data-euiicon-type="/base/internal/actions/icons/catalog-only"]')
    ).toBeInTheDocument();
  });

  it('renders an icon component without throwing', () => {
    mockGetConnectorTypeIcon.mockReturnValue(ConnectorIconsMap.get('.slack2'));

    const { container } = renderIcon({ actionTypeId: '.slack2' });

    expect(container.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });
});
