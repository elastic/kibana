/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazy } from 'react';

/** Lazy-loaded package policy input var field, for rendering outside Fleet's own app. */
export const LazyPackagePolicyInputVarField = lazy(() =>
  import('../applications/fleet/sections/agent_policy/create_package_policy_page/components/steps/components/package_policy_input_var_field').then(
    (module) => ({ default: module.PackagePolicyInputVarField })
  )
);
