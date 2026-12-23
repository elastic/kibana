/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { globalTeardownHook } from '@kbn/scout';
import { FF_DUAL_PROCESS_ENABLED } from '../../../../../common';
import { uninstallEntityStoreSuiteWithKbnClient } from '../../../common/fixtures/helpers';

globalTeardownHook(
  'Uninstall Entity Store for logs extraction API suite',
  async ({ apiServices, esClient, kbnClient }) => {
    await uninstallEntityStoreSuiteWithKbnClient({ esClient, kbnClient });
    await apiServices.core.settings({
      'feature_flags.overrides': { [FF_DUAL_PROCESS_ENABLED]: null },
    });
  }
);
