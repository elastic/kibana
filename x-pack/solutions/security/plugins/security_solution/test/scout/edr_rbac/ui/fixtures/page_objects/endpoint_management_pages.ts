/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Locator, ScoutPage } from '@kbn/scout-security';
import { ArtifactListPage } from '../../../../edr_artifacts/ui/fixtures/page_objects/artifact_list';
import type { EndpointManagementArea } from '../endpoint_management_areas';

const ARTIFACT_LIST_CONTAINER_SUFFIX = '-container';

/** The routed Endpoint management pages and the Fleet agent list, opened by URL. */
export class EndpointManagementPagesPage {
  readonly noPrivilegesPage: Locator;
  readonly fleetAgentListTable: Locator;
  readonly fleetMissingPrivilegesPrompt: Locator;
  /**
   * Kibana's own denial page, served instead of an app the role has no feature privilege for. Scoped by
   * its title because the unauthenticated page renders the same `promptPage` test subject.
   */
  readonly appAccessDeniedPage: Locator;

  constructor(private readonly page: ScoutPage) {
    this.noPrivilegesPage = this.page.testSubj.locator('noPrivilegesPage');
    this.fleetAgentListTable = this.page.testSubj.locator('fleetAgentListTable');
    this.fleetMissingPrivilegesPrompt = this.page.testSubj.locator('missingPrivilegesPrompt');
    this.appAccessDeniedPage = this.page.testSubj
      .locator('promptPage')
      .filter({ hasText: 'You do not have permission to access the requested page' });
  }

  readyContent({ readyTestSubj }: EndpointManagementArea): Locator {
    return this.page.testSubj.locator(readyTestSubj);
  }

  /**
   * The add control of an artifact list page: the header button when the list has items, the empty
   * state's button when it has none. Neither renders for a role without write access.
   */
  artifactAddControl({ pagePath, readyTestSubj }: EndpointManagementArea): Locator {
    if (!readyTestSubj.endsWith(ARTIFACT_LIST_CONTAINER_SUFFIX)) {
      throw new Error(`${pagePath} is not an artifact list page`);
    }
    const prefix = readyTestSubj.slice(0, -ARTIFACT_LIST_CONTAINER_SUFFIX.length);

    const artifactList = new ArtifactListPage(this.page);

    return artifactList.pageAddButton(prefix).or(artifactList.emptyStateAddButton(prefix));
  }

  /**
   * Waits for either outcome, granted or denied, so the spec asserts which one rendered instead of
   * racing a page that is still resolving its privileges.
   */
  async goto(area: EndpointManagementArea): Promise<void> {
    await this.page.gotoApp(`security${area.pagePath}`, {
      readyWhen: this.readyContent(area).or(this.noPrivilegesPage),
    });
  }

  async gotoFleetAgents(): Promise<void> {
    await this.page.gotoApp('fleet', {
      readyWhen: this.fleetAgentListTable
        .or(this.fleetMissingPrivilegesPrompt)
        .or(this.appAccessDeniedPage),
    });
  }
}
