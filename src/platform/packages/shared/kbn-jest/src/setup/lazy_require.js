/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Loaded only with KBN_JEST_LAZY_REQUIRE. A lazily required module can first load inside a test,
// so modules that register Jest hooks (Jest rejects hooks registered inside a test) or capture
// globals that tests replace (lodash keeps `Date.now`) when they load are loaded here, before the
// tests run.
require('lodash');

if (typeof document !== 'undefined') {
  require('@testing-library/user-event');
}
