/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { expandWithImplicitConsumers } from './scout_implicit_consumers.ts';

const WORKFLOWS_EXTENSIONS_MODULE = '@kbn/workflows-extensions';

const createMockLog = (): ToolingLog =>
  ({ info: jest.fn(), warning: jest.fn() }) as unknown as ToolingLog;

describe('expandWithImplicitConsumers — workflow trigger catalog', () => {
  it('adds workflows_extensions when a publisher changes common trigger schemas', () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(['@kbn/cases-plugin']),
      ['x-pack/platform/plugins/shared/cases/common/workflows/triggers/index.ts'],
      log
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
    expect(expanded.has('@kbn/cases-plugin')).toBe(true);
  });

  it('adds workflows_extensions for entity_store singular workflow/triggers layout', () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(['@kbn/entity-store-plugin']),
      ['x-pack/platform/plugins/shared/entity_store/server/workflow/triggers/index.ts'],
      log
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it('adds workflows_extensions for alerting_v2 workflow_extensions registration', () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(['@kbn/alerting-v2-plugin']),
      [
        'x-pack/platform/plugins/shared/alerting_v2/server/lib/workflow_extensions/register_trigger_definitions.ts',
      ],
      log
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it('adds workflows_extensions when a connector spec changes its events', () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(['@kbn/connector-specs']),
      ['src/platform/packages/shared/kbn-connector-specs/src/specs/supabase/events.ts'],
      log,
      createChangedContent()
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
    expect(expanded.has('@kbn/connector-specs')).toBe(true);
  });

  it('adds workflows_extensions when a connector topic changes an event schema', () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(['@kbn/connector-topics']),
      ['src/platform/packages/shared/kbn-connector-topics/src/events/supabase.ts'],
      log,
      createChangedContent()
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it('does not add workflows_extensions for unrelated plugin changes', () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(['@kbn/alerting-v2-plugin']),
      ['x-pack/platform/plugins/shared/alerting_v2/server/routes/foo.ts'],
      log
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(false);
    expect(expanded.has('@kbn/alerting-v2-plugin')).toBe(true);
  });
});

describe('expandWithImplicitConsumers — saved object types', () => {
  const CORE_MODULE = '@kbn/core';

  it.each([
    'src/platform/plugins/shared/dashboard/server/dashboard_saved_object/dashboard_saved_object.ts',
    'x-pack/platform/plugins/shared/cases/server/saved_object_types/cases/mappings.ts',
    'x-pack/platform/plugins/shared/fleet/server/saved_objects/index.ts',
  ])('adds core when a change touches %s', (file) => {
    const expanded = expandWithImplicitConsumers(new Set(), [file], createMockLog());

    expect(expanded.has(CORE_MODULE)).toBe(true);
  });

  it.each([
    'x-pack/platform/plugins/shared/alerting/server/routes/create_rule.ts',
    'src/platform/plugins/shared/saved_objects_management/public/lib/fetch_export_objects.ts',
  ])('does not add core when a change touches %s', (file) => {
    const expanded = expandWithImplicitConsumers(new Set(), [file], createMockLog());

    expect(expanded.has(CORE_MODULE)).toBe(false);
  });
});

describe('expandWithImplicitConsumers — ignored files', () => {
  it('adds no consumers for a Jest-only change under an embeddables path', () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      ['x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.test.ts'],
      createMockLog()
    );

    expect(expanded).toEqual(new Set());
  });

  it('adds no consumers for a Jest-only change under a workflow triggers path', () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [
        'x-pack/platform/plugins/shared/alerting/common/workflows/triggers/alert_status_changed.test.ts',
      ],
      createMockLog()
    );

    expect(expanded).toEqual(new Set());
  });

  it('still adds consumers for a source change mixed with Jest-only changes', () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [
        'x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.test.ts',
        'x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.ts',
      ],
      createMockLog()
    );

    expect(expanded.has('@kbn/dashboard-plugin')).toBe(true);
  });
});
