/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AllowedHierarchy } from './types';

/** The one REST path every device request uses. */
export const RPC_PATH = '/rpc';

/**
 * Device request element names.
 *
 * Junos maps a command to a request element by feature rather than by name - `show chassis
 * hardware` is `get-chassis-inventory` - so `get-<command>` is never a safe assumption. Every name
 * below was run against a Juniper vSRX on Junos 23.2R2.21 and is kept here, in this one place, so
 * a device that answers to another name needs a single-line change.
 */
export const RPC = {
  /** `show version`, used by the connection test. */
  softwareInformation: 'get-software-information',
  /** `show system information`. */
  systemInformation: 'get-system-information',
  /** `show security flow session`; answers `<flow-session-information>`. */
  flowSessionRead: 'get-flow-session-information',
  /** `clear security flow session`; answers `<clear-flow-session-information>`. */
  flowSessionClear: 'clear-flow-session',
  /**
   * `show security policies`, the operational view. The connector does not use it: it hides a
   * suspended policy, so the policy actions read the configuration instead. Recorded here because
   * the name is not the one the command suggests.
   */
  firewallPolicies: 'get-firewall-policies',
  /** The security policies subtree element inside `get-configuration`. */
  policiesSubtree: 'policies',
} as const;

/**
 * The configuration subtrees the read-only device request action may read. The keys are typed by
 * ALLOWED_HIERARCHIES, the list the input schema accepts, so the two cannot drift: a hierarchy
 * with no path, or a path with no hierarchy, does not compile.
 */
export const HIERARCHY_PATHS: Record<AllowedHierarchy, readonly string[]> = {
  'security-policies': ['security', RPC.policiesSubtree],
  'security-address-book': ['security', 'address-book'],
  applications: ['applications'],
  'security-zones': ['security', 'zones'],
};

/** The shared address book every zone without a book of its own uses. */
export const DEFAULT_ADDRESS_BOOK = 'global';
