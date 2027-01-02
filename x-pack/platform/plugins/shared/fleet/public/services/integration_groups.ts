/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

import type { PackageSpecIcon } from '../../common/types';

export interface IntegrationGroup {
  title: string;
  description: string;
  icons: PackageSpecIcon[];
}

/**
 * Static descriptors for the initial set of integration collection tiles, and the
 * allowlist for grouping: manifest groups without an entry here stay ungrouped.
 * Keys match the `group` field value in the member package manifests, so adding a
 * group requires a matching elastic/integrations PR tagging the members.
 */
export const INTEGRATION_GROUPS: Record<string, IntegrationGroup> = {
  nginx: {
    title: i18n.translate('xpack.fleet.integrationGroups.nginx.title', {
      defaultMessage: 'Nginx',
    }),
    description: i18n.translate('xpack.fleet.integrationGroups.nginx.description', {
      defaultMessage:
        'Collect logs and metrics from Nginx web servers using Elastic Agent. Choose from ECS-based or OTel-based collection.',
    }),
    icons: [],
  },
  redis: {
    title: i18n.translate('xpack.fleet.integrationGroups.redis.title', {
      defaultMessage: 'Redis',
    }),
    description: i18n.translate('xpack.fleet.integrationGroups.redis.description', {
      defaultMessage:
        'Collect logs and metrics from Redis using Elastic Agent. Choose from ECS-based or OTel-based collection.',
    }),
    icons: [],
  },
  prometheus: {
    title: i18n.translate('xpack.fleet.integrationGroups.prometheus.title', {
      defaultMessage: 'Prometheus',
    }),
    description: i18n.translate('xpack.fleet.integrationGroups.prometheus.description', {
      defaultMessage:
        'Collect metrics from Prometheus endpoints using Elastic Agent. Choose from direct scraping or OpenTelemetry Collector-based collection.',
    }),
    icons: [],
  },
  mysql: {
    title: i18n.translate('xpack.fleet.integrationGroups.mysql.title', {
      defaultMessage: 'MySQL',
    }),
    description: i18n.translate('xpack.fleet.integrationGroups.mysql.description', {
      defaultMessage:
        'Collect logs and metrics from MySQL using Elastic Agent. Choose from ECS-based or OTel-based collection.',
    }),
    icons: [],
  },
  iis: {
    title: i18n.translate('xpack.fleet.integrationGroups.iis.title', {
      defaultMessage: 'IIS',
    }),
    description: i18n.translate('xpack.fleet.integrationGroups.iis.description', {
      defaultMessage:
        'Collect logs and metrics from Microsoft Internet Information Services (IIS) using Elastic Agent. Choose from ECS-based or OTel-based collection.',
    }),
    icons: [],
  },
  docker: {
    title: i18n.translate('xpack.fleet.integrationGroups.docker.title', {
      defaultMessage: 'Docker',
    }),
    description: i18n.translate('xpack.fleet.integrationGroups.docker.description', {
      defaultMessage:
        'Collect logs and metrics from Docker containers using Elastic Agent. Choose from ECS-based or OTel-based collection.',
    }),
    icons: [],
  },
  apache: {
    title: i18n.translate('xpack.fleet.integrationGroups.apache.title', {
      defaultMessage: 'Apache HTTP Server',
    }),
    description: i18n.translate('xpack.fleet.integrationGroups.apache.description', {
      defaultMessage:
        'Collect logs and metrics from Apache HTTP Server using Elastic Agent. Choose from ECS-based or OTel-based collection.',
    }),
    icons: [],
  },
};

/** An allowlisted group with at least two distinct member packages. */
export interface IntegrationGroupMatch<T> {
  /** The manifest `group` id, a key of `INTEGRATION_GROUPS`. */
  id: string;
  group: IntegrationGroup;
  /** Every item in the group, in input order, including several items for the same package. */
  items: T[];
  /** One item per member package (the first one seen), in input order. */
  packages: T[];
  /** The member package named after the group (the ECS package), whose icon represents it. */
  namedPackage?: T;
}

/**
 * Splits packages into integration groups and everything else. This is the single grouping rule
 * for the catalogue and global search: packages sharing an allowlisted manifest `group` form one
 * integration when the group has at least two distinct packages; otherwise they stay ungrouped.
 */
export const groupIntegrations = <T extends { name: string; group?: string }>(
  items: readonly T[]
): { groups: Array<IntegrationGroupMatch<T>>; ungrouped: T[] } => {
  const byGroup = new Map<string, T[]>();
  for (const item of items) {
    if (item.group && INTEGRATION_GROUPS[item.group]) {
      const groupItems = byGroup.get(item.group) ?? [];
      groupItems.push(item);
      byGroup.set(item.group, groupItems);
    }
  }

  const groups: Array<IntegrationGroupMatch<T>> = [];
  const groupedItems = new Set<T>();
  for (const [id, groupItems] of byGroup) {
    const packagesByName = new Map<string, T>();
    for (const item of groupItems) {
      if (!packagesByName.has(item.name)) {
        packagesByName.set(item.name, item);
      }
    }
    // A single package (possibly with several policy templates) is not a group.
    if (packagesByName.size < 2) {
      continue;
    }
    groupItems.forEach((item) => groupedItems.add(item));
    groups.push({
      id,
      group: INTEGRATION_GROUPS[id],
      items: groupItems,
      packages: [...packagesByName.values()],
      namedPackage: packagesByName.get(id),
    });
  }

  return { groups, ungrouped: items.filter((item) => !groupedItems.has(item)) };
};

export type IntegrationSchema = 'ecs' | 'otel';

/**
 * The schema of a package. Packages don't declare one yet (ingest-dev#10256), so until they do this
 * reads the `_otel` naming convention of OTel packages in a group, such as `nginx_otel`.
 */
export const getPackageSchema = (pkg: { name: string; group?: string }): IntegrationSchema =>
  pkg.name.endsWith('_otel') ? 'otel' : 'ecs';

/** An installed integration: one technology plus its schema, made of one or more packages. */
export interface InstalledIntegrationMatch<T> {
  /** `<group or package name>:<schema>`, unique per integration. */
  id: string;
  /** The allowlisted manifest group, when the packages belong to one. */
  groupId?: string;
  group?: IntegrationGroup;
  schema: IntegrationSchema;
  /** Member packages, in input order. */
  packages: T[];
  /** The package whose title and icon represent the integration. */
  representative: T;
}

/**
 * Splits installed packages into integrations, the rows of the management page: packages sharing an
 * allowlisted manifest `group` and a schema form one integration, and every other package is its own.
 * Uses the same allowlist as `groupIntegrations`, but a group of one package is still an integration,
 * and schemas are never mixed.
 */
export const groupInstalledIntegrations = <T extends { name: string; group?: string }>(
  items: readonly T[]
): Array<InstalledIntegrationMatch<T>> => {
  const byId = new Map<string, InstalledIntegrationMatch<T>>();
  for (const item of items) {
    const schema = getPackageSchema(item);
    const groupId = item.group && INTEGRATION_GROUPS[item.group] ? item.group : undefined;
    const id = `${groupId ?? item.name}:${schema}`;
    const existing = byId.get(id);
    if (existing) {
      existing.packages.push(item);
      // The package named after the group represents it, like `nginx` for Nginx (ECS).
      if (item.name === groupId) existing.representative = item;
      continue;
    }
    byId.set(id, {
      id,
      groupId,
      group: groupId ? INTEGRATION_GROUPS[groupId] : undefined,
      schema,
      packages: [item],
      representative: item,
    });
  }
  return [...byId.values()];
};
