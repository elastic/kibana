/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { ServiceStatus } from '@kbn/core-status-common';
import { ServiceStatusLevels } from '@kbn/core-status-common';
import type { StatusService } from './status_service';
import type { InternalStatusServiceSetup } from './types';
import type { StatusServiceSetup } from './contracts';
import type { CoreStatus } from '@kbn/core-status-common';
import { lazyObject } from '@kbn/lazy-object';

const available: ServiceStatus = {
  level: ServiceStatusLevels.available,
  summary: 'Service is working',
};
const availableCoreStatus: CoreStatus = {
  elasticsearch: available,
  savedObjects: available,
};

const createSetupContractMock = () => {
  const setupContract: jest.Mocked<StatusServiceSetup> = lazyObject({
    core$: new BehaviorSubject(availableCoreStatus),
    overall$: new BehaviorSubject(available),
    set: jest.fn(),
    dependencies$: new BehaviorSubject({}),
    derivedStatus$: new BehaviorSubject(available),
    isStatusPageAnonymous: jest.fn().mockReturnValue(false),
  });

  return setupContract;
};

const createInternalSetupContractMock = () => {
  const setupContract: jest.Mocked<InternalStatusServiceSetup> = lazyObject({
    core$: new BehaviorSubject(availableCoreStatus),
    coreOverall$: new BehaviorSubject(available),
    overall$: new BehaviorSubject(available),
    isStatusPageAnonymous: jest.fn().mockReturnValue(false),
    plugins: lazyObject({
      set: jest.fn(),
      getDependenciesStatus$: jest.fn(),
      getDerivedStatus$: jest.fn(),
    }),
  });

  return setupContract;
};

type StatusServiceContract = PublicMethodsOf<StatusService>;

const createMock = () => {
  const mocked: jest.Mocked<StatusServiceContract> = lazyObject({
    preboot: jest.fn(),
    setup: jest.fn().mockReturnValue(createInternalSetupContractMock()),
    setReady: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
  });
  return mocked;
};

export const statusServiceMock = {
  create: createMock,
  createSetupContract: createSetupContractMock,
  createInternalSetupContract: createInternalSetupContractMock,
};
