/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import {
  engineRetiredResponse,
  PRIVILEGE_MONITORING_ENGINE_RETIRED_ERROR,
} from './engine_retired';

describe('engineRetiredResponse', () => {
  it('answers with a 400 and the retirement message instead of a server error', () => {
    const response = httpServerMock.createResponseFactory();

    engineRetiredResponse(response);

    expect(response.custom).toHaveBeenCalledTimes(1);
    const [{ statusCode, body }] = response.custom.mock.calls[0];
    expect(statusCode).toBe(400);
    expect(JSON.parse((body as Buffer).toString())).toEqual({
      message: PRIVILEGE_MONITORING_ENGINE_RETIRED_ERROR,
      status_code: 400,
    });
  });

  it('points to Watchlists in the message', () => {
    expect(PRIVILEGE_MONITORING_ENGINE_RETIRED_ERROR).toContain('Watchlists');
  });
});
