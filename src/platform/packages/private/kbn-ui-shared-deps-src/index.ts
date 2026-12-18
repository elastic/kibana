/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  distDir,
  jsFilename,
  heavyJsFilename,
  heavyStubJsFilename,
  cssDistFilename,
  heavyCssDistFilename,
  externals,
} from './src/definitions';

/**
 * Absolute path to the distributable directory
 */
export { distDir };

/**
 * Filename of the main bundle file in the distributable directory
 */
export { jsFilename };

/**
 * Filenames of the editor dependencies bundle and of its stub for anonymous pages
 */
export { heavyJsFilename, heavyStubJsFilename };

/**
 * Filename of the main bundle file in the distributable directory
 */
export { cssDistFilename, heavyCssDistFilename };

/**
 * Externals mapping inteded to be used in a webpack config
 */
export { externals };
