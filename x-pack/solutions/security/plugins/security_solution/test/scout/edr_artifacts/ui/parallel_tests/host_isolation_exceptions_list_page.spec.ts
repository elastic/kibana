/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describeArtifactListPageItemScoped } from '../fixtures/artifact_list_item_scoped_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

// The agnostic `endpoint_host_isolation_exceptions` list is also written by
// `host_isolation_exceptions_policy_tab.spec.ts` and
// `host_isolation_exceptions_ip_edit.spec.ts`, which may run on other workers
// at the same time. This suite never wipes the list: it creates uniquely
// named, per-policy items, deletes only those, and mocks the empty states.
describeArtifactListPageItemScoped(getArtifactTabCase('hostIsolationExceptions'), {
  minimalWriteRole: true,
});
