/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import type { KibanaRequester } from './auth';
import { enableAlertZeroSettings } from './kibana_setup';

const createRequester = (settings: Record<string, object>) => {
  const request = jest.fn().mockImplementation(async ({ method }: { method: string }) => ({
    data: method === 'GET' ? { settings } : {},
  }));
  const kbn: KibanaRequester = { request: request as KibanaRequester['request'] };
  return { kbn, request };
};

describe('enableAlertZeroSettings', () => {
  it('skips settings the config overrides, which Kibana refuses to write', async () => {
    const { kbn, request } = createRequester({
      'securitySolution:enableAlertZero': { isOverridden: true, userValue: true },
    });

    await enableAlertZeroSettings(kbn, new ToolingLog());

    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'POST',
        body: {
          changes: {
            'securitySolution:alertAnalysisWorkflowEnabled': true,
            'contextEngine:enabled': true,
            'genAiSettings:tokenUsageTracking': true,
          },
        },
      })
    );
  });

  it('writes nothing when every setting is overridden', async () => {
    const { kbn, request } = createRequester({
      'securitySolution:enableAlertZero': { isOverridden: true, userValue: true },
      'securitySolution:alertAnalysisWorkflowEnabled': { isOverridden: true, userValue: true },
      'contextEngine:enabled': { isOverridden: true, userValue: true },
      'genAiSettings:tokenUsageTracking': { isOverridden: true, userValue: true },
    });

    await enableAlertZeroSettings(kbn, new ToolingLog());

    expect(request).toHaveBeenCalledTimes(1);
  });
});
