/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const fs = require('fs');
const path = require('path');
const yaml = require('yaml');

const input = process.argv[2];
if (!input) {
  throw new Error('Provide the path to a Weaver resolved/2.0 YAML file');
}
const registry = yaml.parse(fs.readFileSync(input, 'utf8'));
if (registry.file_format !== 'resolved/2.0') {
  throw new Error('Expected a Weaver resolved/2.0 registry');
}
fs.writeFileSync(
  path.join(__dirname, '../server/services/fields_metadata/otel_registry.json'),
  `${JSON.stringify(registry)}\n`
);
