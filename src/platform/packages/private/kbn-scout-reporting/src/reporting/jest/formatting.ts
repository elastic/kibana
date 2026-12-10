/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const STACK_FRAME_LINE = /(\r\n|\r|\n)\s+at .*/g;

export const MAX_TEST_TITLE_LENGTH = 1024;

/**
 * Remove stack frames from a test title, as they embed machine-specific absolute paths
 */
export const stripStackFrames = (title: string): string => title.replace(STACK_FRAME_LINE, '');

/**
 * Cap a test title so it stays within the keyword limit of the Scout events mapping
 */
export const truncateTitle = (title: string): string =>
  title.length > MAX_TEST_TITLE_LENGTH ? title.slice(0, MAX_TEST_TITLE_LENGTH) : title;

/**
 * Make a test title safe to report by removing stack frames and capping its length
 */
export const sanitizeTestTitle = (title: string): string => truncateTitle(stripStackFrames(title));
