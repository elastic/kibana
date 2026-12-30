/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ListExternalSourceTypesResponse } from '@kbn/alerting-v2-schemas';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { ExternalSourceTypesService } from '../../lib/services/external_source_types_service/external_source_types_service';
import { createRouteDependencies } from '../test_utils';
import { ListExternalSourceTypesRoute } from './list_external_source_types_route';

describe('ListExternalSourceTypesRoute', () => {
  it('responds with every external source type and its availability', async () => {
    const body: ListExternalSourceTypesResponse = {
      inbound_events_enabled: true,
      types: [
        {
          type: 'datadog',
          connector_type_id: '.datadog',
          available: false,
          minimum_license_required: 'enterprise',
          checks: {
            connector_type_registered: true,
            enabled_in_config: true,
            enabled_in_license: false,
          },
        },
      ],
    };
    const service = new ExternalSourceTypesService(
      actionsMock.createSetup(),
      actionsMock.createStart()
    );
    jest.spyOn(service, 'listTypes').mockReturnValue(body);
    const { ctx, response } = createRouteDependencies();

    await new ListExternalSourceTypesRoute(ctx, service).handle();

    expect(response.ok).toHaveBeenCalledWith({ body });
  });
});
