/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const ELASTIC_SUPPORT_LINK = 'https://support.elastic.co/';

/**
 * This is the page for managing your snapshots on Cloud.
 */
export const CLOUD_SNAPSHOTS_PATH = 'elasticsearch/snapshots/';

export const ELASTICSEARCH_CONFIG_ROUTE = '/api/internal/cloud/elasticsearch_config';

export const ORGANIZATION_ACCESS_ROUTE = '/internal/cloud/organization_access';

export const PROJECTS_ROUTE = '/internal/cloud/projects';

/**
 * Without UIAM, users with any of these roles are shown Cloud billing links.
 */
export const CLOUD_BILLING_ROLES: readonly string[] = ['superuser', 'admin'];

/**
 * Serverless project roles whose members are allowed to edit Search Power on Cloud.
 */
export const SEARCH_POWER_EDITOR_ROLES: readonly string[] = ['superuser', 'admin', 'developer'];

/**
 * Query string that opens the Cloud project page on the "Search AI Lake settings" tab with the Search Power editor expanded.
 */
export const CLOUD_PROJECT_SEARCH_POWER_QUERY = 'tab=settings&edit=search_power';
