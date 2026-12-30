/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Type } from '@kbn/config-schema';
import { MAX_CONNECTOR_TYPE_ID_LENGTH } from '@kbn/connector-specs';
import { AuthzDisabled } from '@kbn/core-security-server';
import { httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { licenseStateMock } from '../../../lib/license_state.mock';
import { actionsClientMock } from '../../../mocks';
import { mockHandlerArguments } from '../../_mock_handler_arguments';
import { getConnectorIconRoute } from './get_icon';

const connectorTypeId = '.catalog-connector';
const icon = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><title>Connector</title></svg>');

function setupRoute() {
  const router = httpServiceMock.createRouter();
  const licenseState = licenseStateMock.create();
  licenseState.getLicenseInformation.mockReturnValue({
    showAppLink: true,
    enableAppLink: true,
    message: '',
  });
  const actionsClient = actionsClientMock.create();
  getConnectorIconRoute(router, licenseState);
  const [config, handler] = router.get.mock.calls[0];
  const response = httpServerMock.createResponseFactory();

  return {
    config,
    licenseState,
    actionsClient,
    response,
    requestIcon: (id: string) => {
      const [context, request] = mockHandlerArguments({ actionsClient }, { params: { id } });
      return handler(context, request, response);
    },
  };
}

describe('getConnectorIconRoute', () => {
  it('registers an internal, space-independent route that serves static files', () => {
    const { config } = setupRoute();

    expect(config.path).toBe('/internal/actions/connector_types/{id}/icon');
    expect(config.options).toEqual({ access: 'internal', spaceIsolated: false });
    expect(config.security).toEqual({ authz: AuthzDisabled.serveStaticFiles });
  });

  it('returns 200 with the SVG bytes and serving headers', async () => {
    const { actionsClient, response, requestIcon } = setupRoute();
    actionsClient.getConnectorIcon.mockReturnValue(icon);

    await requestIcon(connectorTypeId);

    expect(actionsClient.getConnectorIcon).toHaveBeenCalledWith(connectorTypeId);
    expect(response.ok).toHaveBeenCalledWith({
      body: icon,
      headers: {
        'content-type': 'image/svg+xml',
        'content-disposition': 'attachment',
        'x-content-type-options': 'nosniff',
        'cache-control': 'max-age=600',
      },
    });
  });

  it('returns 404 when a catalog connector has no stored icon', async () => {
    const { response, requestIcon } = setupRoute();

    await requestIcon(connectorTypeId);

    expect(response.notFound).toHaveBeenCalledWith();
  });

  it('returns 404 for an unknown connector type when another icon exists', async () => {
    const { actionsClient, response, requestIcon } = setupRoute();
    actionsClient.getConnectorIcon.mockImplementation((id) =>
      id === connectorTypeId ? icon : undefined
    );

    await requestIcon('.unknown-connector');

    expect(response.notFound).toHaveBeenCalledWith();
  });

  it('rejects connector type IDs above the length limit', () => {
    const { config } = setupRoute();
    const { request } = config.validate as { request: { params: Type<{ id: string }> } };
    const maxLengthId = 'a'.repeat(MAX_CONNECTOR_TYPE_ID_LENGTH);

    expect(request.params.validate({ id: maxLengthId })).toEqual({ id: maxLengthId });
    expect(() => request.params.validate({ id: `${maxLengthId}a` })).toThrow('maximum length');
  });

  it('rejects the request before looking up the icon when the Actions license disallows access', async () => {
    const { licenseState, actionsClient, requestIcon } = setupRoute();
    licenseState.getLicenseInformation.mockReturnValue({
      showAppLink: true,
      enableAppLink: false,
      message: 'Actions license is unavailable',
    });

    await expect(requestIcon(connectorTypeId)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    expect(actionsClient.getConnectorIcon).not.toHaveBeenCalled();
  });
});
