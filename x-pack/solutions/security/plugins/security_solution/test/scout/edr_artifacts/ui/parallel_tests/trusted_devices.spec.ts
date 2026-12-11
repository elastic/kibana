/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describeArtifactTabPolicyDetailsItemScoped } from '../fixtures/artifact_tabs_item_scoped_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

// Trusted devices has a policy tab suite only, so it stays one file. The suite
// never wipes the agnostic `endpoint_trusted_devices` list: it creates uniquely
// named, per-policy items, deletes only those, and mocks the empty states.
describeArtifactTabPolicyDetailsItemScoped(getArtifactTabCase('trustedDevices'));
