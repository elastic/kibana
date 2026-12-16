/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import type { GraphRebuildFixtureKey } from './fixtures';
import { GRAPH_REBUILD_FIXTURES } from './fixtures';
import { runGraphRebuildFixture } from './run_graph_rebuild_fixture';
import { spaceTest as test } from '..';
import type { WorkflowsApiServicesFixture } from '..';
import type { WorkflowsPageObjects } from '../page_objects';

/**
 * The test of a rebuild spec: it rebuilds the fixture through the graph and fails on any difference that is not one
 * of the fixture's known gaps. The spec keeps its own `test.describe` and hooks: Scout reads the tags and the file of
 * a test from where it is declared, and the workers are shared out by spec file.
 */
export const rebuildsThroughGraph =
  (key: GraphRebuildFixtureKey) =>
  async ({
    page,
    pageObjects,
    apiServices,
    scoutSpace,
  }: {
    page: ScoutPage;
    pageObjects: WorkflowsPageObjects;
    apiServices: WorkflowsApiServicesFixture;
    scoutSpace: { id: string };
  }): Promise<void> => {
    test.setTimeout(GRAPH_REBUILD_FIXTURES[key].timeoutMs);
    const result = await runGraphRebuildFixture(key, {
      page,
      pageObjects,
      apiServices,
      spaceId: scoutSpace.id,
    });
    // The comparison itself is asserted by the runner; this is that it had steps to compare.
    expect(result.total).toBeGreaterThan(0);
  };
