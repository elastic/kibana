/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout-oblt';
import type { CreateKubernetesOnboardingFlowRouteResponse } from '../../../../server/routes/kubernetes/route';

const KUBERNETES_FLOW_RESPONSE: CreateKubernetesOnboardingFlowRouteResponse = {
  onboardingId: 'scout-onboarding-id',
  apiKeyEncoded: 'scout-api-key',
  elasticsearchUrl: 'http://localhost:9220',
  elasticAgentVersionInfo: {
    agentVersion: '9.0.0',
    agentBaseVersion: '9.0.0',
    agentDockerImageVersion: '9.0.0',
  },
  managedOtlpServiceUrl: 'https://scout.ingest.example:443',
};

const OTEL_PACKAGES = ['system_otel', 'kubernetes_otel'];

/** Stubs the requests that install Fleet packages, so no install outlives the test. */
export const mockPackageInstalls = async (page: ScoutPage) => {
  // The Kubernetes flow installs `system`, `kubernetes` and `kubernetes_otel` on the server.
  await page.route(
    (url) => url.pathname.endsWith('/internal/observability_onboarding/kubernetes/flow'),
    (route) => route.fulfill({ json: KUBERNETES_FLOW_RESPONSE })
  );

  // The host pages install the OTel packages from the browser unless Fleet reports them installed.
  await page.route(
    (url) => OTEL_PACKAGES.some((name) => url.pathname.endsWith(`/api/fleet/epm/packages/${name}`)),
    (route) => route.fulfill({ json: { item: { version: '0.0.0', status: 'installed' } } })
  );
};
