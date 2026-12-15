/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * How a capabilities section is compared with its expectation: `toStrictEqual` when the whole
 * section is known, `toMatchObject` when only the entries the suite owns are asserted.
 */
export type ExpectationMatcher = 'toStrictEqual' | 'toMatchObject';
