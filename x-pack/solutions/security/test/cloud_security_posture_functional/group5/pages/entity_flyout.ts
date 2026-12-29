/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  waitForPluginInitialized,
  waitForEntityDataIndexed,
  dataViewRouteHelpersFactory,
  installEntityStoreV2,
  uninstallEntityStoreV2,
  waitForEntityStoreV2Running,
} from '../../../cloud_security_posture_api/utils';
import { testSubjectIds } from '../../constants/test_subject_ids';
import type { SecurityTelemetryFtrProviderContext } from '../../config.base';
import type { EsArchiveVariant } from '../../constants/es_archive_variants';
import { ES_ARCHIVES, ES_ARCHIVE_VARIANTS } from '../../constants/es_archive_variants';
import { createEsArchiveLoader } from '../../utils/es_archive_loader';
import {
  DAY_MS,
  createRiskScoreFixtures,
  getReferenceScoreTime,
} from '../../utils/risk_score_fixtures';

const {
  VISUALIZATIONS_SECTION_HEADER_TEST_ID,
  VISUALIZATIONS_SECTION_CONTENT_TEST_ID,
  GRAPH_PREVIEW_CONTENT_TEST_ID,
  GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID,
  GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID,
} = testSubjectIds;

// Entities of the `entity_store_v2` archive: the origin communicates with the peer.
const AI_SUMMARY_ORIGIN_ENTITY_ID = 'host:origin-pinned-server';
const AI_SUMMARY_ORIGIN_HOST_NAME = 'origin-pinned-server';
const AI_SUMMARY_PEER_ENTITY_ID = 'host:relationship-target-server';
const AI_SUMMARY_FLYOUT_SCOPE_ID = 'entity-analytics-home-table';
const AI_SUMMARY_GRAPH_RANGE_QUERY = `cspq=(filters:!(),groupBy:!(none),pageFilters:!(),pageIndex:0,query:(language:kuery,query:%27%27),sort:!(!(%27@timestamp%27,desc)))`;

// eslint-disable-next-line import/no-default-export
export default function (context: SecurityTelemetryFtrProviderContext) {
  // FTR allows a single top-level suite per file: one nested suite runs per fixture variant
  describe('Security Entity Analytics - Entity Flyout Graph', function () {
    this.tags(['cloud_security_posture_graph_viz']);

    ES_ARCHIVE_VARIANTS.forEach((variant) => defineSuite(context, variant));
  });
}

const defineSuite = (
  { getPageObjects, getService }: SecurityTelemetryFtrProviderContext,
  variant: EsArchiveVariant
) => {
  const { indexMode } = variant;
  const archiveLoader = createEsArchiveLoader({ getService }, variant);
  const es = getService('es');
  const retry = getService('retry');
  const logger = getService('log');
  const supertest = getService('supertest');
  const esArchiver = getService('esArchiver');
  const kibanaServer = getService('kibanaServer');
  const testSubjects = getService('testSubjects');
  const pageObjects = getPageObjects([
    'common',
    'header',
    'expandedFlyoutGraph',
    'entityFlyout',
    'timePicker',
  ]);
  const expandedFlyoutGraph = pageObjects.expandedFlyoutGraph;
  const entityFlyout = pageObjects.entityFlyout;

  describe(indexMode, function () {
    before(async () => {
      await waitForPluginInitialized({ retry, supertest, logger });

      await kibanaServer.uiSettings.update({
        'securitySolution:enableAssetInventory': true,
        'securitySolution:entityStoreEnableV2': true,
      });

      // Initialize security-solution-default data-view (required by entity store)
      const dataView = dataViewRouteHelpersFactory(supertest);
      await dataView.create('security-solution');

      // Install Entity Store V2 and initialize engines so the entities table is visible
      await installEntityStoreV2({ supertest, logger });
      await waitForEntityStoreV2Running({ supertest, retry, logger });
    });

    after(async () => {
      await uninstallEntityStoreV2({ supertest, logger });
      await kibanaServer.uiSettings.update({
        'securitySolution:enableAssetInventory': false,
        'securitySolution:entityStoreEnableV2': false,
      });
    });

    describe('entity relationships', () => {
      before(async () => {
        await esArchiver.load(ES_ARCHIVES.entityStoreV2);

        await waitForEntityDataIndexed({
          es,
          logger,
          retry,
          entitiesIndex: '.entities.v2.latest.*',
          expectedCount: 51,
        });
      });

      after(async () => {
        await esArchiver.unload(ES_ARCHIVES.entityStoreV2);
      });

      it('should group same-type actors and isolate the pinned origin actor (actor grouping & pinning)', async () => {
        // Scenario (matching the API integration test in graph.ts):
        // - origin-pinned-server (Linux Server / AWS EC2 Instance) is the origin entity.
        //   It is auto-pinned by the frontend when the entity flyout opens.
        //   It has a communicates_with relationship to relationship-target-server.
        // - grouped-actor-server-1 and grouped-actor-server-2 share the same type/subtype
        //   and both communicate with relationship-target-server.
        //   They should collapse into a single grouped relationship node.
        // - different-subtype-actor-server has a different subtype (GCP Compute Instance)
        //   and should produce its own separate relationship node.
        // - administers-target-server-admin (User / AWS IAM User) administers
        //   relationship-target-server, exercising a second relationship type (administers)
        //   on the same target — added to cover ENTITY_RELATIONSHIP_FIELDS growing past the
        //   ES|QL FORK 8-branch limit (see fetch_entity_relationships_graph.ts batching).
        //
        // Expected graph after opening the entity flyout for origin-pinned-server
        // and clicking "show entity relationships" on relationship-target-server:
        //   Entity nodes (5):
        //     - origin-pinned-server (solo, pinned as origin)
        //     - grouped-actor-server-1 + grouped-actor-server-2 (merged group, count=2)
        //     - different-subtype-actor-server (solo, different subtype)
        //     - administers-target-server-admin (solo, administers relationship)
        //     - relationship-target-server (target)
        //   Relationship nodes (4): one per distinct actor group/relationship type

        // Navigate directly to the entity analytics home page with the entity flyout
        // open for origin-pinned-server (host type). The legacy `flyout` URL parameter is
        // translated by the flyout v2 legacy-URL interop into the new (EUI) host flyout, so it
        // opens without needing to interact with the datagrid.
        await pageObjects.common.navigateToUrlWithBrowserHistory(
          'securitySolution',
          '/entity_analytics_home_page',
          `?cspq=(filters:!(),groupBy:!(none),pageFilters:!(),pageIndex:0,query:(language:kuery,query:%27%27),sort:!(!(%27@timestamp%27,desc)))&flyout=(preview:!(),right:(id:host-panel,params:(contextID:entity-analytics-home-table,entityId:%27host:origin-pinned-server%27,hostName:origin-pinned-server,scopeId:entity-analytics-home-table)))`,
          { ensureCurrentUrl: false }
        );
        await pageObjects.header.waitUntilLoadingHasFinished();

        // Wait for the host entity flyout to open
        await entityFlyout.assertEntityPanelIsOpen('host');

        // Expand the Visualizations section in the flyout if it is collapsed
        // (same pattern as NetworkEventsPageObject.flyout.expandVisualizations)
        const vizContent = await testSubjects.find(VISUALIZATIONS_SECTION_CONTENT_TEST_ID);
        const isVizVisible = (await vizContent.getSize()).height > 0;
        if (!isVizVisible) {
          await testSubjects.click(VISUALIZATIONS_SECTION_HEADER_TEST_ID);
        }

        // Wait for the graph preview to appear, then expand to full view
        await testSubjects.existOrFail(GRAPH_PREVIEW_CONTENT_TEST_ID, { timeout: 10000 });
        await expandedFlyoutGraph.expandGraph();
        await expandedFlyoutGraph.waitGraphIsLoaded();

        // Initial graph: origin-pinned-server → (relationship-target-server as target entity from entityIds)
        // The origin entity is pinned automatically, so it appears as a solo node.

        // Show entity relationships for relationship-target-server
        await expandedFlyoutGraph.showEntityRelationships('host:relationship-target-server');
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // Assert 5 entity nodes: origin (solo), group of 2, different-subtype (solo),
        // administers-target-server-admin (solo), target
        await expandedFlyoutGraph.assertGraphNodesNumber(
          5 + // entity nodes
            4 // relationship nodes (one per actor group/relationship type)
        );

        // origin-pinned-server must exist as its own solo node (pinned, never merged)
        await expandedFlyoutGraph.assertNodeExists('host:origin-pinned-server');

        // relationship-target-server is the target
        await expandedFlyoutGraph.assertNodeExists('host:relationship-target-server');

        // different-subtype-actor-server appears as a solo node (different subtype)
        await expandedFlyoutGraph.assertNodeExists('host:different-subtype-actor-server');

        // administers-target-server-admin appears as a solo node (administers relationship,
        // different actor type from the communicates_with hosts)
        await expandedFlyoutGraph.assertNodeExists('user:administers-target-server-admin');

        // 4 relationship nodes: 3 with label "Communicates with", 1 with label "Administers"
        const relationshipNodeIds = [
          'rel(host:origin-pinned-server-communicates_with)',
          'rel(host:different-subtype-actor-server-communicates_with)',
          'rel(user:administers-target-server-admin-administers)',
        ];
        for (const nodeId of relationshipNodeIds) {
          await expandedFlyoutGraph.assertNodeExists(nodeId);
        }

        // The merged group node ID is the SHA-256 hash of the two actor IDs
        // (grouped-actor-server-1 and grouped-actor-server-2), stable across runs.
        const mergedGroupNodeId =
          '963a0686f85174e29eab1617a99b27256d5c627b666ea55e67aa3299d70c227e';
        await expandedFlyoutGraph.assertNodeExists(mergedGroupNodeId);

        // --- Phase 2: open the grouped node preview panel and show entity relationships
        //              for the first entity in the group ---
        // showEntityDetails clicks the node expand button then "Show entity details",
        // which opens the grouped preview panel listing both members.
        await expandedFlyoutGraph.showEntityDetails(mergedGroupNodeId);
        await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);

        // Click the actions (⋯) button on the first entity row in the panel,
        // then select "Show entity relationships" from the popover.
        // This pins that entity so it splits out of the group into its own node.
        const groupedItemRows = await testSubjects.findAll(
          'GraphGroupedNodePreviewPanelGroupedItem'
        );
        const actionsBtn = await groupedItemRows[0].findByTestSubject(
          'GraphGroupedNodePreviewPanelGroupedItemActionsButton'
        );
        await actionsBtn.click();
        // Scope within the open popover panel to avoid matching NodeToolbar buttons in the graph
        // (which share the same data-test-subj but are always in the DOM with isVisible={true}).
        const showRelPanel1 = await testSubjects.find(GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID);
        await (
          await showRelPanel1.findByTestSubject(
            GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID
          )
        ).click();
        await pageObjects.header.waitUntilLoadingHasFinished();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // --- Phase 4: hide entity relationships from the same grouped panel row ---
        // The grouped panel is still open. Click the actions button on the same row
        // and select "Hide entity relationships" — this unpins the entity and it
        // merges back into the group.
        await actionsBtn.click();
        // Scope within the open popover panel to avoid cross-node toolbar mis-clicks.
        const hideRelPanel1 = await testSubjects.find(GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID);
        await (
          await hideRelPanel1.findByTestSubject(
            GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID
          )
        ).click();
        await pageObjects.header.waitUntilLoadingHasFinished();

        // Close the grouped node panel to return to the graph and fit the graph into view
        await expandedFlyoutGraph.closeChildFlyout();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // --- Phase 3+4 combined assertion ---
        // After hiding, the entity rejoins the group: back to the original 9 nodes
        //   Entity nodes (5): origin-pinned-server, merged-group (count=2),
        //                     different-subtype-actor-server, administers-target-server-admin,
        //                     target
        //   Relationship nodes (4): back to the original 4
        await expandedFlyoutGraph.assertGraphNodesNumber(5 + 4);
        await expandedFlyoutGraph.assertNodeExists(mergedGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('host:relationship-target-server');
        await expandedFlyoutGraph.assertNodeExists('host:origin-pinned-server');
        await expandedFlyoutGraph.assertNodeExists('host:different-subtype-actor-server');
        await expandedFlyoutGraph.assertNodeExists('user:administers-target-server-admin');
      });

      it('should group same-type targets and isolate a pinned target (target grouping & pinning)', async () => {
        // Scenario:
        // - platform-admin-role (IAM Role) supervises app-team-lead and db-team-lead.
        // - security-admin-group (IAM Group) supervises the same two targets.
        // - app-team-lead and db-team-lead share the same type/sub_type (User / AWS IAM User),
        //   so they collapse into a single grouped TARGET node.
        //
        // Phase 1 — open the entity flyout for platform-admin-role (the origin, auto-pinned):
        //   platform-admin-role → supervises → grouped[app-team-lead, db-team-lead]
        //
        // Phase 2 — open the grouped target preview and click "show entity relationships" on
        //   the first member (app-team-lead, which pins that target). Now security-admin-group is
        //   pulled in. The relationships query only returns rows touching the requested entity IDs
        //   (platform-admin-role and the pinned app-team-lead), so security-admin-group's edge to
        //   db-team-lead is filtered out. The resulting graph is:
        //   - platform-admin-role → app-team-lead and → db-team-lead as separate nodes (a pinned
        //     target is isolated even when its actor is pinned too, so the group splits)
        //   - security-admin-group → app-team-lead (the same node, not a duplicate)
        //
        // Phase 3 — hide entity relationships of app-team-lead to unpin it: the group returns.

        // Navigate directly to the entity analytics home page with the entity flyout open for
        // platform-admin-role (user type).
        await pageObjects.common.navigateToUrlWithBrowserHistory(
          'securitySolution',
          '/entity_analytics_home_page',
          `?cspq=(filters:!(),groupBy:!(none),pageFilters:!(),pageIndex:0,query:(language:kuery,query:%27%27),sort:!(!(%27@timestamp%27,desc)))&flyout=(preview:!(),right:(id:user-panel,params:(contextID:entity-analytics-home-table,scopeId:entity-analytics-home-table,userName:platform-admin-role,entityId:%27user:platform-admin-role%27)))`,
          { ensureCurrentUrl: false }
        );
        await pageObjects.header.waitUntilLoadingHasFinished();

        // Wait for the user entity flyout to open
        await entityFlyout.assertEntityPanelIsOpen('user');

        // Expand the Visualizations section in the flyout if it is collapsed
        const vizContent = await testSubjects.find(VISUALIZATIONS_SECTION_CONTENT_TEST_ID);
        const isVizVisible = (await vizContent.getSize()).height > 0;
        if (!isVizVisible) {
          await testSubjects.click(VISUALIZATIONS_SECTION_HEADER_TEST_ID);
        }

        // Wait for the graph preview to appear, then expand to full view
        await testSubjects.existOrFail(GRAPH_PREVIEW_CONTENT_TEST_ID, { timeout: 10000 });
        await expandedFlyoutGraph.expandGraph();
        await expandedFlyoutGraph.waitGraphIsLoaded();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // The merged TARGET group node ID is the SHA-256 hash of the two sorted target IDs
        // (user:app-team-lead and user:db-team-lead), stable across runs.
        const mergedTargetGroupNodeId =
          '386380dd630642e9f92ec82c7fed634b62981c3fd0c47bc97842f9887a5e9344';

        // Phase 1: platform-admin-role → supervises → grouped[app-team-lead, db-team-lead]
        //   Entity nodes (2): platform-admin-role (origin), merged target group (count=2)
        //   Relationship nodes (1): rel(platform-admin-role-supervises)
        await expandedFlyoutGraph.assertGraphNodesNumber(2 + 1);
        await expandedFlyoutGraph.assertNodeExists('user:platform-admin-role');
        await expandedFlyoutGraph.assertNodeExists(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('rel(user:platform-admin-role-supervises)');

        // Phase 2: open the grouped target preview panel and show relationships of the first
        // member (pins it). showEntityDetails clicks the node expand button then
        // "Show entity details", opening the grouped preview panel listing both members.
        await expandedFlyoutGraph.showEntityDetails(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertPreviewPanelGroupedItemTitleLinkNumber(2);

        // Click the actions (⋯) button on the first entity row in the panel, then select
        // "Show entity relationships" — this pins that target so it splits out of the group.
        const groupedItemRows = await testSubjects.findAll(
          'GraphGroupedNodePreviewPanelGroupedItem'
        );
        const actionsBtn = await groupedItemRows[0].findByTestSubject(
          'GraphGroupedNodePreviewPanelGroupedItemActionsButton'
        );
        await actionsBtn.click();
        // Scope within the open popover panel to avoid matching NodeToolbar buttons in the graph
        // (which share the same data-test-subj but are always in the DOM with isVisible={true}).
        const showRelPanel2 = await testSubjects.find(GROUPED_ITEM_ACTIONS_POPOVER_PANEL_TEST_ID);
        await (
          await showRelPanel2.findByTestSubject(
            GRAPH_NODE_POPOVER_SHOW_ENTITY_RELATIONSHIPS_ITEM_ID
          )
        ).click();
        await pageObjects.header.waitUntilLoadingHasFinished();
        await expandedFlyoutGraph.closeChildFlyout();
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // Phase 2 assertions:
        //   Entity nodes (4): platform-admin-role, app-team-lead (the pinned target, shared by both
        //                     actors), db-team-lead, security-admin-group
        //   Relationship nodes (2): rel(platform-admin-role-supervises),
        //                           rel(security-admin-group-supervises)
        await expandedFlyoutGraph.assertGraphNodesNumber(4 + 2);

        // The pinned target splits out of platform-admin-role's group, so the group is gone and
        // both targets are separate nodes.
        await expandedFlyoutGraph.assertNodeExists('user:platform-admin-role');
        await expandedFlyoutGraph.assertNodeExists('rel(user:platform-admin-role-supervises)');
        await expandedFlyoutGraph.assertNodeDoesNotExist(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('user:app-team-lead');
        await expandedFlyoutGraph.assertNodeExists('user:db-team-lead');

        // security-admin-group is pulled in and supervises the same app-team-lead node.
        await expandedFlyoutGraph.assertNodeExists('user:security-admin-group');
        await expandedFlyoutGraph.assertNodeExists('rel(user:security-admin-group-supervises)');

        // --- Phase 3: hide entity relationships of the same target to unpin it ---
        // app-team-lead is its own node now, so toggle "Hide entity relationships" from its
        // toolbar. Unpinning re-merges it with db-team-lead and removes security-admin-group
        // (it was only in the graph because of the pin).
        await expandedFlyoutGraph.showEntityRelationships('user:app-team-lead');
        await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

        // Back to the original 3 nodes:
        //   Entity nodes (2): platform-admin-role, merged target group (count=2)
        //   Relationship nodes (1): rel(platform-admin-role-supervises)
        await expandedFlyoutGraph.assertGraphNodesNumber(2 + 1);
        await expandedFlyoutGraph.assertNodeExists('user:platform-admin-role');
        await expandedFlyoutGraph.assertNodeExists(mergedTargetGroupNodeId);
        await expandedFlyoutGraph.assertNodeExists('rel(user:platform-admin-role-supervises)');
      });

      describe('entity actions across EUID ranking arms', () => {
        // Three Okta events all target the same host (see es_archives/logs_okta_system):
        //   doc A  user.email alice@example.com  -> user:alice@example.com@okta  (ranking pos 0)
        //   doc B  user.name  alice@example.com  -> user:alice@example.com@okta  (ranking pos 3)
        //   doc C  user.email bob@example.com    -> user:bob@example.com@okta
        //
        // A and B are the same entity reached through different ranking arms, and C is a
        // look-alike that shares B's login-shaped `user.name`. Pivoting from the shared host
        // therefore surfaces all three, which is what makes this a useful counterpart to the
        // events-flyout tests: those assert the filter text, this asserts what the filter finds.
        // The entity store archive is already loaded by the enclosing `entity relationships`
        // block; only the Okta events are specific to this test.
        before(async () => {
          await archiveLoader.loadLogs(ES_ARCHIVES.logsOktaSystem);
        });

        after(async () => {
          await esArchiver.unload(ES_ARCHIVES.logsOktaSystem);
        });

        it('expands from an entity to its events and then to the other actors on the same target', async () => {
          const ALICE = 'user:alice@example.com@okta';
          const HOST = 'host:okta-demo-host-1';

          await pageObjects.common.navigateToUrlWithBrowserHistory(
            'securitySolution',
            '/entity_analytics_home_page',
            // `userName` and `entityId` both contain `@` and `.`, which RISON requires to be quoted
            // (%27) — an unquoted value silently fails to parse and the flyout never opens.
            `?cspq=(filters:!(),groupBy:!(none),pageFilters:!(),pageIndex:0,query:(language:kuery,query:%27%27),sort:!(!(%27@timestamp%27,desc)))&flyout=(preview:!(),right:(id:user-panel,params:(contextID:entity-analytics-home-table,scopeId:entity-analytics-home-table,userName:%27alice@example.com%27,entityId:%27${ALICE}%27)))`,
            { ensureCurrentUrl: false }
          );
          await pageObjects.header.waitUntilLoadingHasFinished();

          await entityFlyout.assertEntityPanelIsOpen('user');

          const vizContent = await testSubjects.find(VISUALIZATIONS_SECTION_CONTENT_TEST_ID);
          const isVizVisible = (await vizContent.getSize()).height > 0;
          if (!isVizVisible) {
            await testSubjects.click(VISUALIZATIONS_SECTION_HEADER_TEST_ID);
          }

          await testSubjects.existOrFail(GRAPH_PREVIEW_CONTENT_TEST_ID, { timeout: 10000 });
          await expandedFlyoutGraph.expandGraph();
          await expandedFlyoutGraph.waitGraphIsLoaded();

          // The entity graph hardcodes a `now-30d` range (see graph_visualization.tsx) and ignores
          // the `timerange` URL param, so the fixtures' absolute timestamps fall outside it. Widen
          // the range through the picker the graph actually reads — it lives inside the graph's
          // search bar, which is collapsed by default and must be opened first.
          await expandedFlyoutGraph.showSearchBar();
          await pageObjects.timePicker.setAbsoluteRange(
            'Jan 1, 2022 @ 00:00:00.000',
            'Dec 31, 2026 @ 23:59:59.999'
          );
          await expandedFlyoutGraph.waitGraphIsLoaded();

          // The entity flyout graph opens on the entity alone — no events until an action is taken.
          await expandedFlyoutGraph.assertGraphNodesNumber(1);
          await expandedFlyoutGraph.assertNodeExists(ALICE);

          // "Show this entity's actions" filters on the arm that resolved this entity in the store
          // (user.email, ranking position 0), so it finds doc A only — not doc B, which resolves to
          // the same entity through user.name. That cross-arm gap is the known limitation tracked in
          // https://github.com/elastic/kibana/issues/262882.
          await expandedFlyoutGraph.showActionsByEntity(ALICE);
          await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

          // 3 nodes: the doc A label, alice (actor), and the host it targeted.
          await expandedFlyoutGraph.assertGraphNodesNumber(3);
          await expandedFlyoutGraph.assertNodeExists(ALICE);
          await expandedFlyoutGraph.assertNodeExists(HOST);
          await expandedFlyoutGraph.assertNodeExists(
            'label(device.user.add)ln(euid-okta-doc-a)oe(0)oa(0)'
          );

          // Pivoting on the host pulls in every event that targeted it, which reaches the two docs
          // alice's own filter could not: doc B (same entity, different arm) and doc C (the
          // look-alike sharing her login-shaped user.name but resolving to bob).
          await expandedFlyoutGraph.showActionsOnEntity(HOST);
          await expandedFlyoutGraph.clickOnFitGraphIntoViewControl();

          // 7 rendered nodes — react-flow renders the stacking container as a node too:
          //   3 label nodes (docs A, B, C), 3 entity nodes (alice, bob, host), 1 group container.
          // Docs A and B stack together because they share the same actor→target pair.
          await expandedFlyoutGraph.assertGraphNodesNumber(7);

          // bob is now present as his own node: doc C shares alice's `user.name` but carries
          // `user.email: bob@example.com`, so the EUID ranking resolves it to a different entity.
          await expandedFlyoutGraph.assertNodeExists('user:bob@example.com@okta');
          await expandedFlyoutGraph.assertNodeExists(ALICE);
          await expandedFlyoutGraph.assertNodeExists(HOST);

          // doc B is reachable from the host even though alice's own actions filter missed it.
          await expandedFlyoutGraph.assertNodeExists(
            'label(user.lifecycle.activate)ln(euid-okta-doc-b)oe(0)oa(0)'
          );
          await expandedFlyoutGraph.assertNodeExists(
            'label(device.user.add)ln(euid-okta-doc-c)oe(0)oa(0)'
          );
        });
      });

      // The legacy `flyout` param carries no lookup mode, so the resolved flyout is opened
      // through the flyoutV2 descriptor instead.
      const openOriginHostFlyout = async (mode: 'single' | 'resolved'): Promise<void> => {
        const flyoutParam =
          mode === 'resolved'
            ? `flyoutV2=!((kind:host,hostName:${AI_SUMMARY_ORIGIN_HOST_NAME},entityId:%27${AI_SUMMARY_ORIGIN_ENTITY_ID}%27,scopeId:${AI_SUMMARY_FLYOUT_SCOPE_ID},mode:resolved))`
            : `flyout=(preview:!(),right:(id:host-panel,params:(contextID:${AI_SUMMARY_FLYOUT_SCOPE_ID},entityId:%27${AI_SUMMARY_ORIGIN_ENTITY_ID}%27,hostName:${AI_SUMMARY_ORIGIN_HOST_NAME},scopeId:${AI_SUMMARY_FLYOUT_SCOPE_ID})))`;
        await pageObjects.common.navigateToUrlWithBrowserHistory(
          'securitySolution',
          '/entity_analytics_home_page',
          `?${AI_SUMMARY_GRAPH_RANGE_QUERY}&${flyoutParam}`,
          { ensureCurrentUrl: false }
        );
        await pageObjects.header.waitUntilLoadingHasFinished();
        await entityFlyout.assertEntityPanelIsOpen('host');

        const vizContent = await testSubjects.find(VISUALIZATIONS_SECTION_CONTENT_TEST_ID);
        const isVizVisible = (await vizContent.getSize()).height > 0;
        if (!isVizVisible) {
          await testSubjects.click(VISUALIZATIONS_SECTION_HEADER_TEST_ID);
        }
        await testSubjects.existOrFail(GRAPH_PREVIEW_CONTENT_TEST_ID, { timeout: 10000 });
      };

      const openGraphTool = async (): Promise<void> => {
        await expandedFlyoutGraph.expandGraph();
        await expandedFlyoutGraph.waitGraphIsLoaded();
      };

      describe('entity AI summary on the graph origin entity card', () => {
        const SINGLE_SUMMARY_TEXT =
          'Unusual outbound connections from this host to a rarely seen peer.';
        const RESOLVED_SUMMARY_TEXT =
          'Across its resolution group, this host shows unusual outbound connections.';
        // The summaries live in the entity store metadata data stream of the (default) space.
        const METADATA_DATA_STREAM = '.entities.v2.metadata.default';
        const seededSummaryIds: string[] = [];

        const seedAiSummary = async ({
          text,
          variantId,
        }: {
          text: string;
          variantId?: 'resolved';
        }): Promise<void> => {
          const now = new Date();
          const { _id: summaryId } = await es.index({
            index: METADATA_DATA_STREAM,
            // Data streams only accept `create` operations.
            op_type: 'create',
            document: {
              '@timestamp': now.toISOString(),
              'event.kind': 'event',
              'event.action': 'ai_summary_generated',
              'entity.id': AI_SUMMARY_ORIGIN_ENTITY_ID,
              'entity.type': 'host',
              'Ai_summary.generated_by': 'manual',
              'Ai_summary.generated_at': now.getTime(),
              'Ai_summary.highlights': [{ title: 'Network activity', text }],
              'Ai_summary.staleness': { enabled_signals: [], snapshot: {} },
              ...(variantId ? { 'Ai_summary.variant_id': variantId } : {}),
            },
            refresh: true,
          });
          seededSummaryIds.push(summaryId);
        };

        const deleteSeededAiSummaries = async (): Promise<void> => {
          if (seededSummaryIds.length === 0) return;
          await es.deleteByQuery({
            index: METADATA_DATA_STREAM,
            query: { ids: { values: seededSummaryIds } },
            refresh: true,
            conflicts: 'proceed',
          });
          seededSummaryIds.length = 0;
        };

        afterEach(async () => {
          await deleteSeededAiSummaries();
        });

        it('shows the AI summary only on the origin card and opens the entity details from it', async () => {
          await seedAiSummary({ text: SINGLE_SUMMARY_TEXT });

          await openOriginHostFlyout('single');

          // The non-interactive graph preview in the flyout shows no summary.
          await expandedFlyoutGraph.assertPreviewHasNoAiSummary();

          await openGraphTool();

          // The origin card shows the seeded summary, a non-origin card has none.
          await expandedFlyoutGraph.assertNodeAiSummary(
            AI_SUMMARY_ORIGIN_ENTITY_ID,
            SINGLE_SUMMARY_TEXT
          );
          await expandedFlyoutGraph.assertNodeHasNoAiSummary(AI_SUMMARY_PEER_ENTITY_ID);

          // "View full summary" opens the entity flyout of the origin. Whether the flyout the graph
          // was opened from stays mounted underneath the graph tool depends on how it was opened,
          // so compare against the number of host panels before the click instead of assuming one.
          const hostPanelsBeforeClick = await entityFlyout.getEntityPanelCount('host');
          await expandedFlyoutGraph.clickNodeAiSummaryViewDetails(AI_SUMMARY_ORIGIN_ENTITY_ID);
          await entityFlyout.assertEntityPanelCount('host', hostPanelsBeforeClick + 1);
        });

        it('shows the flyout header badges only on the origin card', async () => {
          await openOriginHostFlyout('single');

          // The non-interactive graph preview in the flyout shows no badge row.
          await expandedFlyoutGraph.assertPreviewHasNoHeaderBadges();

          await openGraphTool();

          // The origin host is in the entity store with a Moderate risk level. It has no alias,
          // so the source badge is "Entity Store"; the resolved count is covered by the API test.
          await expandedFlyoutGraph.assertNodeHeaderBadges(AI_SUMMARY_ORIGIN_ENTITY_ID, {
            type: 'Host',
            source: 'Entity Store',
            riskLevel: 'Moderate',
          });
          await expandedFlyoutGraph.assertNodeHasNoHeaderBadges(AI_SUMMARY_PEER_ENTITY_ID);
        });

        describe('resolved mode', () => {
          beforeEach(async () => {
            // Only a resolved-variant summary exists: it is not a fallback for the single mode.
            await seedAiSummary({ text: RESOLVED_SUMMARY_TEXT, variantId: 'resolved' });
          });

          it('shows the resolved summary on the origin card of a flyout opened in resolved mode', async () => {
            await openOriginHostFlyout('resolved');
            await openGraphTool();

            await expandedFlyoutGraph.assertNodeAiSummary(
              AI_SUMMARY_ORIGIN_ENTITY_ID,
              RESOLVED_SUMMARY_TEXT
            );
            await expandedFlyoutGraph.assertNodeHasNoAiSummary(AI_SUMMARY_PEER_ENTITY_ID);
          });

          it('shows no summary on the origin card of a flyout opened in single mode', async () => {
            await openOriginHostFlyout('single');
            await openGraphTool();

            await expandedFlyoutGraph.assertNodeHasNoAiSummary(AI_SUMMARY_ORIGIN_ENTITY_ID);
          });
        });
      });

      describe('entity risk score on the graph origin entity card', () => {
        const ENTITY_STORE_LATEST_INDEX = '.entities.v2.latest.default-00001';
        // The origin host in the entity store archive has a score of 65 and a Moderate level.
        const ORIGIN_RISK_SCORE = '65.00';
        const ORIGIN_OWN_REFERENCE_SCORE = 45;
        // The score of the origin's resolution group and the score of that group before the range.
        const GROUP_RISK_SCORE = 80;
        const GROUP_REFERENCE_SCORE = 70;
        const ALIAS_ENTITY_ID = 'host:origin-pinned-alias';
        const ALIAS_DOCUMENT_ID = 'origin-pinned-alias';
        const ORIGIN_DOCUMENT_ID = 'origin-pinned-server';

        const riskScoreFixtures = createRiskScoreFixtures({ getService });
        let isResolutionGroupSeeded = false;

        // The entity flyout graph hardcodes a `now-30d` range start (see graph_visualization.tsx),
        // and reads the reference score in the 2 hours before it. The start moves with the clock,
        // so it is computed when seeding, 60 minutes before it (or 180 for a score out of the window).
        const seedOriginReferenceScore = async ({
          score,
          scoreType,
          minutesBeforeStart,
        }: {
          score: number;
          scoreType: 'base' | 'resolution';
          minutesBeforeStart?: number;
        }): Promise<void> => {
          await riskScoreFixtures.seedReferenceScore({
            entityType: 'host',
            entityId: AI_SUMMARY_ORIGIN_ENTITY_ID,
            name: AI_SUMMARY_ORIGIN_HOST_NAME,
            score,
            level: 'Moderate',
            scoreType,
            timestamp: getReferenceScoreTime(Date.now() - 30 * DAY_MS, minutesBeforeStart),
          });
        };

        // Makes the origin host the target of a resolution group of two records: an alias that
        // resolves to it, and the group's score and level on the origin's own record.
        const seedResolutionGroup = async (): Promise<void> => {
          isResolutionGroupSeeded = true;
          await es.index({
            index: ENTITY_STORE_LATEST_INDEX,
            id: ALIAS_DOCUMENT_ID,
            document: {
              '@timestamp': new Date().toISOString(),
              entity: {
                EngineMetadata: { Type: 'host' },
                id: ALIAS_ENTITY_ID,
                name: 'Origin Pinned Alias',
                relationships: { resolution: { resolved_to: AI_SUMMARY_ORIGIN_ENTITY_ID } },
              },
              host: { name: 'origin-pinned-alias' },
            },
            refresh: true,
          });
          await es.update({
            index: ENTITY_STORE_LATEST_INDEX,
            id: ORIGIN_DOCUMENT_ID,
            doc: {
              entity: {
                relationships: {
                  resolution: {
                    risk: {
                      calculated_level: 'High',
                      calculated_score: GROUP_RISK_SCORE,
                      calculated_score_norm: GROUP_RISK_SCORE,
                    },
                  },
                },
              },
            },
            refresh: true,
          });
        };

        const removeResolutionGroup = async (): Promise<void> => {
          if (!isResolutionGroupSeeded) return;
          isResolutionGroupSeeded = false;
          await es.delete(
            { index: ENTITY_STORE_LATEST_INDEX, id: ALIAS_DOCUMENT_ID, refresh: true },
            { ignore: [404] }
          );
          await es.update({
            index: ENTITY_STORE_LATEST_INDEX,
            id: ORIGIN_DOCUMENT_ID,
            script: { source: "ctx._source.entity.relationships.remove('resolution')" },
            refresh: true,
          });
        };

        before(async () => {
          await riskScoreFixtures.ensureIndex();
        });

        after(async () => {
          await riskScoreFixtures.removeCreatedIndex();
        });

        afterEach(async () => {
          await riskScoreFixtures.deleteSeededScores();
          await removeResolutionGroup();
        });

        it('shows the risk score and its change since the range start on the origin card only', async () => {
          await seedOriginReferenceScore({
            score: ORIGIN_OWN_REFERENCE_SCORE,
            scoreType: 'base',
          });

          await openOriginHostFlyout('single');

          // The non-interactive graph preview in the flyout shows no risk score section.
          await expandedFlyoutGraph.assertPreviewHasNoRiskScoreSection();

          await openGraphTool();

          // 65 now, 45 in the 2 hours before the range: up by 20.
          await expandedFlyoutGraph.assertNodeRiskScoreSection(AI_SUMMARY_ORIGIN_ENTITY_ID, {
            score: ORIGIN_RISK_SCORE,
            change: '+20.00 ↑',
          });
          // A non-origin card keeps the small score badge in its header and has no section.
          await expandedFlyoutGraph.assertNodeHasNoRiskScoreSection(AI_SUMMARY_PEER_ENTITY_ID);
          await expandedFlyoutGraph.assertNodeHasHeaderRiskScoreBadge(AI_SUMMARY_PEER_ENTITY_ID);
        });

        it('shows no change when the last score before the range is more than 2 hours older than it', async () => {
          await seedOriginReferenceScore({
            score: ORIGIN_OWN_REFERENCE_SCORE,
            scoreType: 'base',
            minutesBeforeStart: 180,
          });

          await openOriginHostFlyout('single');
          await openGraphTool();

          await expandedFlyoutGraph.assertNodeRiskScoreSection(AI_SUMMARY_ORIGIN_ENTITY_ID, {
            score: ORIGIN_RISK_SCORE,
          });
        });

        it('shows the group score, level and change on the origin card of a flyout opened in resolved mode', async () => {
          await seedResolutionGroup();
          // The group is compared with its last group score, not with the origin's own one.
          await seedOriginReferenceScore({
            score: ORIGIN_OWN_REFERENCE_SCORE,
            scoreType: 'base',
          });
          await seedOriginReferenceScore({
            score: GROUP_REFERENCE_SCORE,
            scoreType: 'resolution',
          });

          await openOriginHostFlyout('resolved');
          await openGraphTool();

          await expandedFlyoutGraph.assertNodeHeaderBadges(AI_SUMMARY_ORIGIN_ENTITY_ID, {
            type: 'Host',
            source: 'Resolved from 2 records',
            riskLevel: 'High',
          });
          await expandedFlyoutGraph.assertNodeRiskScoreSection(AI_SUMMARY_ORIGIN_ENTITY_ID, {
            score: `${GROUP_RISK_SCORE}.00`,
            change: `+${GROUP_RISK_SCORE - GROUP_REFERENCE_SCORE}.00 ↑`,
          });
        });
      });
    });
  });
};
