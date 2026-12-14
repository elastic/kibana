/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { expandWithImplicitConsumers } from './scout_implicit_consumers.ts';

const createMockLog = (): ToolingLog =>
  ({ info: jest.fn(), warning: jest.fn() }) as unknown as ToolingLog;

describe('expandWithImplicitConsumers — ignored files', () => {
  it('adds no consumers for a Jest-only change under an embeddables path', () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      ['x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.test.ts'],
      createMockLog()
    );

    expect(expanded).toEqual(new Set());
  });

  it('adds no consumers for a Jest-only change under a workflow triggers path', () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [
        'x-pack/platform/plugins/shared/alerting/common/workflows/triggers/alert_status_changed.test.ts',
      ],
      createMockLog()
    );

    expect(expanded).toEqual(new Set());
  });

  it('still adds consumers for a source change mixed with Jest-only changes', () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [
        'x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.test.ts',
        'x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.ts',
      ],
      createMockLog()
    );

    expect(expanded.has('@kbn/dashboard-plugin')).toBe(true);
  });
});
