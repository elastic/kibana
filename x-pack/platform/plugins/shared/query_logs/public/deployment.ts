/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CloudSetup } from '@kbn/cloud-plugin/public';

export type QueryLogsDeployment = 'ech' | 'selfManaged';

type CloudFlags = Pick<
  CloudSetup,
  'isCloudEnabled' | 'isServerlessEnabled' | 'isEce' | 'isElasticCloudHosted'
>;

/** Returns the deployment when Query logs is in scope, and undefined on Serverless and ECE. */
export const getInScopeDeployment = (cloud?: CloudFlags): QueryLogsDeployment | undefined => {
  if (!cloud?.isCloudEnabled) {
    return 'selfManaged';
  }
  if (cloud.isServerlessEnabled || cloud.isEce || !cloud.isElasticCloudHosted) {
    return undefined;
  }
  return 'ech';
};
