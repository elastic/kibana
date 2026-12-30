/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describeArtifactTabPolicyDetailsItemScoped } from '../fixtures/artifact_tabs_item_scoped_suite';
import { describeEndpointExceptionOrOperator } from '../fixtures/endpoint_exception_or_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

const endpointExceptions = getArtifactTabCase('endpointExceptions');

// The agnostic endpoint exceptions list is also written by
// `endpoint_exceptions_list_page.spec.ts`, which may run on another worker at
// the same time. Neither suite here wipes the list: they create uniquely named
// items and delete only those.
//
// The OR-operator suite stays in this file, after the policy-tab suite, on
// purpose. Its items are global (endpoint exceptions cannot be assigned to a
// policy without the per-policy opt-in, which Cloud runs never make), and the
// policy-tab suite breaks while a global item is on the list. Tests in one
// file run in order on one worker, so the two never overlap.
describeArtifactTabPolicyDetailsItemScoped(endpointExceptions);
describeEndpointExceptionOrOperator(endpointExceptions);
