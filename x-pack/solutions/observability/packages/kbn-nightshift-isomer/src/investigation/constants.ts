/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Slack draws at most two charts in a message.
 * https://docs.slack.dev/reference/block-kit/blocks/data-visualization-block
 */
export const DEFAULT_SHOWN_CHARTS: readonly number[] = [0, 1];
