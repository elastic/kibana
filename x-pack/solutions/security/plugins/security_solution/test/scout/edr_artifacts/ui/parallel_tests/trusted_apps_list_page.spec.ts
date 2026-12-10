/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describeArtifactListPageItemScoped } from '../fixtures/artifact_list_item_scoped_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

// The agnostic `endpoint_trusted_apps` list is also written by
// `trusted_apps_policy_tab.spec.ts` and `trusted_apps_conditions.spec.ts`,
// which may run on another worker at the same time. This suite never wipes
// the list: it creates uniquely named, per-policy items, deletes only those,
// and mocks the empty states.
describeArtifactListPageItemScoped(getArtifactTabCase('trustedApps'), { minimalWriteRole: true });
