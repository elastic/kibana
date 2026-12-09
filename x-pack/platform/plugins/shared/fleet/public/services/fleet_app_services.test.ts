/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createConfigurationMock } from '../mock/plugin_configuration';
import { createStartServices } from '../mock/fleet_start_services';

import type { FleetAppServices } from './fleet_app_services';

describe('Fleet app services', () => {
  let setFleetAppServices: (services: FleetAppServices) => void;
  let getFleetAppServices: () => FleetAppServices;

  beforeEach(() => {
    jest.isolateModules(() => {
      ({ setFleetAppServices, getFleetAppServices } = jest.requireActual('./fleet_app_services'));
    });
  });

  it('throws when read before the plugin has started', () => {
    expect(() => getFleetAppServices()).toThrow(
      'Fleet app services are not available before the Fleet plugin has started'
    );
  });

  it('returns the services that were set', () => {
    const services: FleetAppServices = {
      startServices: createStartServices(),
      config: createConfigurationMock(),
      kibanaVersion: '9.4.0',
      extensions: {},
    };

    setFleetAppServices(services);

    expect(getFleetAppServices()).toBe(services);
  });
});
