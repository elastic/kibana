/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { ActionTypeDisabledError } from '@kbn/actions-plugin/server';
import { actionsClientMock, actionsMock } from '@kbn/actions-plugin/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import {
  createExternalSourceTypesServiceMock,
  type ExternalSourceTypesServiceMock,
} from '../external_source_types_service/external_source_types_service.mock';
import { ExternalSourceConnectorService } from './external_source_connector_service';

describe('ExternalSourceConnectorService', () => {
  let actionsClient: ReturnType<typeof actionsClientMock.create>;
  let typesService: ExternalSourceTypesServiceMock;
  let service: ExternalSourceConnectorService;

  beforeEach(() => {
    actionsClient = actionsClientMock.create();
    const actions = actionsMock.createStart();
    actions.getActionsClientWithRequest.mockResolvedValue(actionsClient);
    typesService = createExternalSourceTypesServiceMock();
    service = new ExternalSourceConnectorService(
      actions,
      httpServerMock.createKibanaRequest(),
      typesService
    );
  });

  it('creates a receive-only Datadog connector and returns its id', async () => {
    actionsClient.create.mockResolvedValue({
      id: 'connector-1',
      actionTypeId: '.datadog',
      name: 'Datadog production',
      isPreconfigured: false,
      isDeprecated: false,
      isSystemAction: false,
      isConnectorTypeDeprecated: false,
    });

    const id = await service.create({ type: 'datadog', name: 'Datadog production' });

    expect(id).toBe('connector-1');
    expect(actionsClient.create).toHaveBeenCalledWith({
      action: {
        actionTypeId: '.datadog',
        name: 'Datadog production',
        isInboundEventsEnabled: true,
        isOutboundActionsEnabled: false,
        config: {},
        secrets: {},
      },
    });
  });

  it('throws the type unavailable error when the connector type is disabled', async () => {
    const typeUnavailable = Boom.forbidden('External source type "datadog" is not available');
    typesService.createTypeUnavailableError.mockReturnValue(typeUnavailable);
    actionsClient.create.mockRejectedValue(
      new ActionTypeDisabledError('Action type .datadog is disabled', 'license_invalid')
    );

    await expect(service.create({ type: 'datadog', name: 'Datadog production' })).rejects.toBe(
      typeUnavailable
    );
    expect(typesService.createTypeUnavailableError).toHaveBeenCalledWith('datadog');
  });

  it('rethrows other create errors', async () => {
    const failure = Boom.forbidden('Unauthorized to create connectors');
    actionsClient.create.mockRejectedValue(failure);

    await expect(service.create({ type: 'datadog', name: 'Datadog production' })).rejects.toBe(
      failure
    );
    expect(typesService.createTypeUnavailableError).not.toHaveBeenCalled();
  });

  it('deletes the connector', async () => {
    await service.delete('connector-1');

    expect(actionsClient.delete).toHaveBeenCalledWith({ id: 'connector-1' });
  });

  it.each([
    ['a saved object not found error', SavedObjectsErrorHelpers.createGenericNotFoundError()],
    ['a 404 Boom error', Boom.notFound()],
  ])('ignores %s when deleting', async (_, error) => {
    actionsClient.delete.mockRejectedValue(error);

    await expect(service.delete('connector-1')).resolves.toBeUndefined();
  });

  it('rethrows other delete errors', async () => {
    const failure = Boom.forbidden('Unauthorized to delete connectors');
    actionsClient.delete.mockRejectedValue(failure);

    await expect(service.delete('connector-1')).rejects.toBe(failure);
  });
});
