/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

require('@kbn/setup-node-env');
const { bundle } = require('@kbn/openapi-bundler');
const { join, resolve } = require('path');

const ROOT = resolve(__dirname, '../..');

(async () => {
  await bundle({
    sourceGlob: join(
      resolve(__dirname, '../../../../packages/kbn-security-solution-detection-common'),
      'common/api/detection_engine/**/*.schema.yaml'
    ),
    outputFilePath: join(
      ROOT,
      'docs/openapi/serverless/security_solution_detections_api_{version}.bundled.schema.yaml'
    ),
    options: {
      includeLabels: ['serverless'],
      prototypeDocument: join(
        ROOT,
        'scripts/openapi/bundle_detections_info/detections_serverless.info.yaml'
      ),
    },
  });

  await bundle({
    sourceGlob: join(
      resolve(__dirname, '../../../../packages/kbn-security-solution-detection-common'),
      'common/api/detection_engine/**/*.schema.yaml'
    ),
    outputFilePath: join(
      ROOT,
      'docs/openapi/ess/security_solution_detections_api_{version}.bundled.schema.yaml'
    ),
    options: {
      includeLabels: ['ess'],
      prototypeDocument: join(
        ROOT,
        'scripts/openapi/bundle_detections_info/detections_ess.info.yaml'
      ),
    },
  });
})();
