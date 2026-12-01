/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export default function loadTests({ loadTestFile }) {
  describe('Preconfiguration updates', () => {
    loadTestFile(require.resolve('./default_output_and_fleet_server_host'));
    loadTestFile(require.resolve('./reset_privileges'));
  });
}
