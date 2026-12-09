/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazy } from 'react';

// Fleet components rendered by Ingest Hub outside the Fleet app. Each one is lazy-loaded so it
// gets its own chunk instead of being pulled into the onboarding app chunk.

// AWS Static Keys Form — standalone credential form
export const LazyAwsStaticKeysForm = lazy(() =>
  import('../components/cloud_connector/aws_connect_setup/aws_static_keys_form').then((module) => ({
    default: module.AwsStaticKeysForm,
  }))
);

// AWS Identity Federation Setup — connector creation/selection
export const LazyAwsIdentityFederationSetup = lazy(() =>
  import('../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup').then(
    (module) => ({ default: module.AwsIdentityFederationSetup })
  )
);

// AWS Temporary Keys Form — standalone (parallel to LazyAwsStaticKeysForm)
export const LazyAwsTemporaryKeysForm = lazy(() =>
  import('../components/cloud_connector/aws_connect_setup/aws_temporary_keys_form').then(
    (module) => ({ default: module.AwsTemporaryKeysForm })
  )
);

// AgentEnrollmentFlyout — ~1500 lines of platform-tab / enroll-command / root-privileges /
// confirmation logic that must stay bit-identical; duplicating it guarantees drift.
// Providers that MUST be present in the host app for this to render without throwing:
//   1. authz: deps.fleet.authz  added to KibanaContextProvider services
//   2. <KibanaVersionContext.Provider value={kibanaVersion}> (useKibanaVersion() throws without it)
//   3. FlyoutContextProvider (useFlyoutContext() throws without it) and FleetStatusProvider
export const LazyAgentEnrollmentFlyout = lazy(() =>
  import('../components/agent_enrollment_flyout').then((m) => ({
    default: m.AgentEnrollmentFlyout,
  }))
);

// Agent policy integration form — renders the policy config step.
export const LazyAgentPolicyIntegrationForm = lazy(() =>
  import('../applications/fleet/sections/agent_policy/components/agent_policy_integration').then(
    (m) => ({ default: m.AgentPolicyIntegrationForm })
  )
);

// Agent status badge — the same badge the Managed integrations table renders: the agent's health,
// or Pending while there is no agent yet.
export const LazyAgentStatusBadge = lazy(() =>
  import('../components/agent_status_badge').then((m) => ({ default: m.AgentStatusBadge }))
);

// Agentless flyouts — step 4 opens these from a service status chip.
export const LazyAgentlessStatusDetailsFlyout = lazy(() =>
  import('../components/agentless_status_details_flyout').then((m) => ({
    default: m.AgentlessStatusDetailsFlyout,
  }))
);
export const LazyAgentlessEnrollmentFlyout = lazy(() =>
  import('../components/agentless_enrollment_flyout').then((m) => ({
    default: m.AgentlessEnrollmentFlyout,
  }))
);
