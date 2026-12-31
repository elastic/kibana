/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup } from '@kbn/core/public';
import { QueryLogsPlugin } from './plugin';
import type { QueryLogsSetupDependencies, QueryLogsStartDependencies } from './types';

const setupPlugin = (cloud?: QueryLogsSetupDependencies['cloud']) => {
  const registerApp = jest.fn();
  new QueryLogsPlugin().setup(
    {} as CoreSetup<QueryLogsStartDependencies>,
    {
      management: { sections: { section: { clusterPerformance: { registerApp } } } },
      cloud,
    } as unknown as QueryLogsSetupDependencies
  );
  return registerApp;
};

describe('QueryLogsPlugin', () => {
  it('registers the page under Cluster performance when in scope', () => {
    expect(setupPlugin()).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'queryLogs', order: 100 })
    );
  });

  it('does not register the page when out of scope', () => {
    const cloud = { isCloudEnabled: true, isServerlessEnabled: true };

    expect(setupPlugin(cloud as QueryLogsSetupDependencies['cloud'])).not.toHaveBeenCalled();
  });
});
