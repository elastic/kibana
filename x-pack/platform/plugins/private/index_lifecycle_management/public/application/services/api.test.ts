/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRequest } from './http';
import { useLoadNodeDetails } from './api';

jest.mock('./http', () => ({
  sendGet: jest.fn(),
  sendPost: jest.fn(),
  sendDelete: jest.fn(),
  useRequest: jest.fn(),
}));

jest.mock('./ui_metric', () => ({ trackUiMetric: jest.fn() }));

describe('useLoadNodeDetails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requests the details of a simple node attribute', () => {
    useLoadNodeDetails('data:hot');

    expect(useRequest).toHaveBeenCalledWith({
      path: 'nodes/data%3Ahot/details',
      method: 'get',
    });
  });

  it('encodes node attributes that contain a forward slash', () => {
    useLoadNodeDetails('rack:eu/west/1');

    expect(useRequest).toHaveBeenCalledWith({
      path: 'nodes/rack%3Aeu%2Fwest%2F1/details',
      method: 'get',
    });
  });
});
