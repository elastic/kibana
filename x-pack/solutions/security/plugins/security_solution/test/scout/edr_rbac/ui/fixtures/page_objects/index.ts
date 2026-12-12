/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, SecurityPageObjects, ScoutTestConfig } from '@kbn/scout-security';
import { createLazyPageObject } from '@kbn/scout-security';
import { ArtifactListPage } from '../../../../edr_artifacts/ui/fixtures/page_objects/artifact_list';
import { EndpointManagementNavPage } from './endpoint_management_nav';
import { EndpointManagementPagesPage } from './endpoint_management_pages';
import { RolePrivilegeSummaryPage } from './role_privilege_summary';

export interface EdrRbacPageObjects extends SecurityPageObjects {
  artifactListPage: ArtifactListPage;
  endpointManagementNav: EndpointManagementNavPage;
  endpointManagementPages: EndpointManagementPagesPage;
  rolePrivilegeSummary: RolePrivilegeSummaryPage;
}

export const extendPageObjects = (
  pageObjects: SecurityPageObjects,
  page: ScoutPage,
  config: ScoutTestConfig
): EdrRbacPageObjects => {
  const artifactListPage = createLazyPageObject(ArtifactListPage, page);

  return {
    ...pageObjects,
    artifactListPage,
    endpointManagementNav: createLazyPageObject(
      EndpointManagementNavPage,
      page,
      config,
      pageObjects.serverlessProjectChromePage
    ),
    endpointManagementPages: createLazyPageObject(
      EndpointManagementPagesPage,
      page,
      artifactListPage
    ),
    rolePrivilegeSummary: createLazyPageObject(RolePrivilegeSummaryPage, page),
  };
};
