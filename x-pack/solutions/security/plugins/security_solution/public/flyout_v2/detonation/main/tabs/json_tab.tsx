/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { JsonTab as SharedJsonTab } from '../../../shared/components/json_tab';
import { DETONATION_DOCUMENT } from '../../report_document';

export const DETONATION_JSON_TAB_TEST_ID = 'detonationJsonTab';

/**
 * JSON tab of the detonation report flyout: the report as JSON with a copy button, like the JSON
 * tab of the alert flyout.
 */
export const JsonTab = memo(() => (
  <SharedJsonTab
    value={DETONATION_DOCUMENT}
    showFooterOffset={false}
    data-test-subj={DETONATION_JSON_TAB_TEST_ID}
  />
));

JsonTab.displayName = 'JsonTab';
