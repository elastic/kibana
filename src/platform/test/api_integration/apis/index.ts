/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FtrProviderContext } from '../ftr_provider_context';

export default function ({ loadTestFile }: FtrProviderContext) {
  describe('apis', () => {
    loadTestFile(require.resolve('./custom_integration'));
    // general (cookies) migrated to Scout: src/core/packages/core/test/scout/api/tests/cookies.spec.ts
    loadTestFile(require.resolve('./event_annotations'));
    loadTestFile(require.resolve('./saved_objects'));
    // short_url migrated to Scout: src/platform/plugins/shared/share/test/scout/api/tests/*_short_url.spec.ts
    // suggestions migrated to Scout: src/platform/plugins/shared/kql/test/scout/api/tests/value_suggestions*.spec.ts
    // status migrated to Scout: src/core/test/scout/api/tests/status.spec.ts
    // stats migrated to Scout: src/platform/plugins/shared/usage_collection/test/scout/api/tests/stats.spec.ts
    // ui_metric migrated to Scout: src/platform/plugins/shared/usage_collection/test/scout/api/tests/ui_metric.spec.ts
    // ui_counters migrated to Scout: src/platform/plugins/shared/usage_collection/test/scout/api/tests/ui_counters.spec.ts
    // telemetry migrated to Scout: src/platform/plugins/shared/telemetry/test/scout/api/tests/telemetry_*.spec.ts
  });
}
