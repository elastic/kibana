/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildRpc, isInactive, list, text, texts, type XmlElement } from './client';

export interface GetConfigurationOptions {
  database?: 'candidate' | 'committed';
  /**
   * Return the configuration as the device applies it: `groups` adds what `apply-groups` supplies,
   * `defaults` also adds the applications Junos OS ships, which live in a hidden group.
   */
  inherit?: 'groups' | 'defaults';
  /** Return the text difference against an earlier committed configuration instead of the tree. */
  compareRollback?: number;
  /** The subtree to read, as nested elements below `<configuration>`. */
  subtree?: object;
}

/** A configuration read. The subtree filter travels in the request body. */
export const getConfigurationBody = (options: GetConfigurationOptions): string =>
  buildRpc('get-configuration', {
    $: {
      ...(options.database === undefined ? {} : { database: options.database }),
      ...(options.inherit === undefined
        ? {}
        : { inherit: options.inherit === 'groups' ? 'inherit' : 'defaults' }),
      ...(options.compareRollback === undefined
        ? {}
        : { compare: 'rollback', rollback: String(options.compareRollback), format: 'text' }),
    },
    ...(options.subtree === undefined ? {} : { configuration: options.subtree }),
  });

/** Nests a path such as security, policies into one filter, with an optional innermost content. */
export const subtreePath = (path: readonly string[], leaf: object | string = ''): object =>
  path.reduceRight<object | string>((inner, name) => ({ [name]: inner }), leaf) as object;

const POLICY_ACTIONS = ['permit', 'deny', 'reject'] as const;

/**
 * The zone-pair security policies of a configuration reply. The device groups policies under
 * `<policy>` zone-pair elements that carry `from-zone-name`, `to-zone-name` and the policies.
 */
export const readPolicies = (configuration: XmlElement) => {
  const security = configuration.security as XmlElement | undefined;
  const policies = security?.policies as XmlElement | undefined;
  // A deactivated `security` or `security policies` element suspends every policy under it.
  const ancestorInactive = isInactive(security) || isInactive(policies);
  return list(policies?.policy).flatMap((pair) => {
    const zones = pair as XmlElement;
    return list(zones.policy).map((entry) => {
      const policy = entry as XmlElement;
      const match = policy.match as XmlElement | undefined;
      const then = policy.then;
      return {
        name: text(policy.name),
        fromZone: text(zones['from-zone-name']),
        toZone: text(zones['to-zone-name']),
        // A deactivated zone pair suspends every policy in it.
        inactive: ancestorInactive || isInactive(zones) || isInactive(policy),
        action:
          then !== null && typeof then === 'object'
            ? POLICY_ACTIONS.find((candidate) => candidate in then)
            : undefined,
        match: {
          sourceAddresses: texts(match?.['source-address']),
          destinationAddresses: texts(match?.['destination-address']),
          applications: texts(match?.application),
        },
      };
    });
  });
};
