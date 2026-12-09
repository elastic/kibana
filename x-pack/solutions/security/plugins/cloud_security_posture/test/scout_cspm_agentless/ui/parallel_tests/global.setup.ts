/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { globalSetupHook } from '@kbn/scout-security';

// An agent-based save creates an agent policy that collects system logs and metrics and monitors
// its agents, which installs these packages from the registry on first use. Installing them here
// keeps those installs out of the tests: the test that saves agent-based first, and whichever test
// loads a page while they run, can otherwise outlast their waits.
const AGENT_POLICY_PACKAGES = ['system', 'elastic_agent'];

globalSetupHook('Agentless CSPM setup', async ({ kbnClient, log }) => {
  log.info('[setup] cloud_security_posture package is pre-installed via server config');
  for (const name of AGENT_POLICY_PACKAGES) {
    await kbnClient.request({
      method: 'POST',
      path: `/api/fleet/epm/packages/${name}`,
      body: { force: true },
    });
    log.info(`[setup] ${name} package installed`);
  }
});
