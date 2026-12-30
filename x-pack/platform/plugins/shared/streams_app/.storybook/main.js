/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { defaultConfig } = require('@kbn/storybook');
const { merge: webpackMerge } = require('webpack-merge');
const { resolve } = require('path');

const CANVAS_DIR = '../public/components/stream_management/data_management/stream_detail_canvas';

// Stories have no canvas machine. No component waits for its first activity there unless a story
// says so, and the nodes read a unit from a story context. The `$` limits the second alias to the
// state management index, so the modules inside that folder keep their own imports.
const mockConfig = {
  resolve: {
    alias: {
      [resolve(__dirname, CANVAS_DIR, 'activity/use_is_awaiting_activity')]: resolve(
        __dirname,
        'mock_use_is_awaiting_activity.ts'
      ),
      [`${resolve(__dirname, CANVAS_DIR, 'state_management')}$`]: resolve(
        __dirname,
        'mock_canvas_state.ts'
      ),
    },
  },
};

module.exports = {
  ...defaultConfig,
  webpackFinal: (config, options) =>
    webpackMerge(defaultConfig.webpackFinal(config, options), mockConfig),
};
