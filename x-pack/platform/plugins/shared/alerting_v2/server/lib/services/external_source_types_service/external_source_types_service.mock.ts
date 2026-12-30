/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ExternalSourceTypesServiceContract } from './external_source_types_service';

export type ExternalSourceTypesServiceMock = jest.Mocked<ExternalSourceTypesServiceContract>;

export const createExternalSourceTypesServiceMock = (): ExternalSourceTypesServiceMock => ({
  listTypes: jest.fn().mockReturnValue({ inbound_events_enabled: true, types: [] }),
  assertTypeAvailable: jest.fn(),
  createTypeUnavailableError: jest.fn().mockReturnValue(Boom.forbidden('type unavailable')),
});
