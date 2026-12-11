/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { BehaviorSubject, EMPTY, Subject } from 'rxjs';
import type { SLOConfig, SLOPluginStartDependencies } from '../../../types';

export const baseTaskConfig: SLOConfig = {
  sloOrphanSummaryCleanUpTaskEnabled: true,
  tempSummaryCleanupTaskEnabled: true,
  healthScanTaskEnabled: true,
  staleInstancesCleanupTaskEnabled: false,
  compositeSloSummaryTaskEnabled: true,
  sliEmptyIndexCleanupTaskEnabled: true,
  esqlRollupTaskEnabled: true,
  enabled: true,
};

interface LicensedStartPlugins {
  plugins: SLOPluginStartDependencies;
  taskManager: ReturnType<typeof taskManagerMock.createStart>;
  setLicense: (type: 'platinum' | 'basic') => void;
  setLicensePending: () => void;
  setLicenseUnavailable: () => void;
}

/** Start plugins with a platinum license, and setters to change the license stream. */
export const createLicensedStartPlugins = (): LicensedStartPlugins => {
  const taskManager = taskManagerMock.createStart();
  const licensing = licensingMock.createStart();
  const setLicense = (type: 'platinum' | 'basic') => {
    licensing.license$ = new BehaviorSubject(licensingMock.createLicense({ license: { type } }));
  };
  const setLicensePending = () => {
    licensing.license$ = new Subject();
  };
  const setLicenseUnavailable = () => {
    licensing.license$ = EMPTY;
  };
  setLicense('platinum');
  const plugins = { licensing, taskManager } as unknown as SLOPluginStartDependencies;
  return { plugins, taskManager, setLicense, setLicensePending, setLicenseUnavailable };
};
