/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import type { AiPolicyId } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';

/** A policy to show on the Policies tab: as it is now, or with the approved values of one revision. */
export interface PolicyFocus {
  readonly policyId: AiPolicyId;
  readonly revision?: number;
  /** Changes on every request, so asking for the same policy again opens it again. */
  readonly nonce: number;
}

const EVENT = 'aiSecurity:focusPolicy';
let nonce = 0;

/**
 * Asks the page to show a policy. The session flyout is a separate tree from the page, so this is the one
 * way between them that needs neither the router nor the flyout's props.
 */
export const requestPolicyFocus = (policyId: AiPolicyId, revision?: number): void => {
  nonce += 1;
  window.dispatchEvent(
    new CustomEvent<PolicyFocus>(EVENT, { detail: { policyId, revision, nonce } })
  );
};

export const usePolicyFocusRequests = (onRequest: (focus: PolicyFocus) => void): void => {
  useEffect(() => {
    const listener = (event: Event) => onRequest((event as CustomEvent<PolicyFocus>).detail);
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, [onRequest]);
};
