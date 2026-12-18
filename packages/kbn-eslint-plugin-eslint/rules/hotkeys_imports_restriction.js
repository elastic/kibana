/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { rules } = require('@typescript-eslint/eslint-plugin');

/**
 * Keep the hotkeys import restrictions independent from `no-restricted-imports`, whose overrides
 * each replace the options of the earlier ones for the files they match.
 */
module.exports = rules['no-restricted-imports'];
