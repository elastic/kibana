/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from "@kbn/tooling-log";
import { expandWithImplicitConsumers } from "./scout_implicit_consumers.ts";

const WORKFLOWS_EXTENSIONS_MODULE = "@kbn/workflows-extensions";

const createMockLog = (): ToolingLog =>
  ({ info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog);

/**
 * Serves changed content from memory. Files missing from `files` are treated as deleted, and
 * `filesWithMatchingChangedLines` stands in for `git diff -G`.
 */
const createChangedContent = ({
  files = {},
  filesWithMatchingChangedLines = [],
}: {
  files?: Record<string, string>;
  filesWithMatchingChangedLines?: readonly string[];
} = {}) => ({
  readFile: jest.fn((file: string): string | undefined => files[file]),
  getFilesWithChangedLinesMatching: jest.fn(
    (_pattern: string): ReadonlySet<string> =>
      new Set(filesWithMatchingChangedLines)
  ),
});

describe("expandWithImplicitConsumers — workflow trigger catalog", () => {
  it("adds workflows_extensions when a publisher changes common trigger schemas", () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(["@kbn/cases-plugin"]),
      [
        "x-pack/platform/plugins/shared/cases/common/workflows/triggers/index.ts",
      ],
      log,
      createChangedContent()
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
    expect(expanded.has("@kbn/cases-plugin")).toBe(true);
  });

  it("adds workflows_extensions for entity_store singular workflow/triggers layout", () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(["@kbn/entity-store-plugin"]),
      [
        "x-pack/platform/plugins/shared/entity_store/server/workflow/triggers/index.ts",
      ],
      log,
      createChangedContent()
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it("adds workflows_extensions for alerting_v2 workflow_extensions registration", () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(["@kbn/alerting-v2-plugin"]),
      [
        "x-pack/platform/plugins/shared/alerting_v2/server/lib/workflow_extensions/register_trigger_definitions.ts",
      ],
      log,
      createChangedContent()
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it("adds workflows_extensions when a connector spec changes its events", () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(["@kbn/connector-specs"]),
      [
        "src/platform/packages/shared/kbn-connector-specs/src/specs/supabase/events.ts",
      ],
      log,
      createChangedContent()
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
    expect(expanded.has("@kbn/connector-specs")).toBe(true);
  });

  it("adds workflows_extensions when a connector topic changes an event schema", () => {
    const log = createMockLog();
    const expanded = expandWithImplicitConsumers(
      new Set(["@kbn/connector-topics"]),
      [
        "src/platform/packages/shared/kbn-connector-topics/src/events/supabase.ts",
      ],
      log,
      createChangedContent()
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it("does not add workflows_extensions for unrelated plugin changes", () => {
    const log = createMockLog();
    const file =
      "x-pack/platform/plugins/shared/alerting_v2/server/routes/foo.ts";
    const expanded = expandWithImplicitConsumers(
      new Set(["@kbn/alerting-v2-plugin"]),
      [file],
      log,
      createChangedContent({
        files: { [file]: "export const registerFooRoute = () => {};" },
      })
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(false);
    expect(expanded.has("@kbn/alerting-v2-plugin")).toBe(true);
  });
});

describe("expandWithImplicitConsumers — workflow custom steps", () => {
  const stepFile =
    "x-pack/platform/plugins/shared/cases/server/workflows/steps/get_case.ts";

  it.each([
    [
      "a common step definition",
      "x-pack/platform/plugins/shared/cases/common/workflows/steps/get_case.ts",
      "export const getCaseStepCommonDefinition: CommonStepDefinition<Input, Output> = {",
    ],
    [
      "a server step definition",
      "x-pack/platform/plugins/shared/cases/server/workflows/steps/get_case.ts",
      "export const getCaseStepDefinition = createServerStepDefinition({",
    ],
    [
      "a public step definition",
      "x-pack/platform/plugins/shared/cases/public/workflows/steps/get_case.ts",
      "export const getCaseStepDefinition = createPublicStepDefinition({",
    ],
    [
      "a step registration in a plugin setup",
      "x-pack/solutions/security/plugins/alertzero/server/plugin.ts",
      "workflowsExtensions.registerStepDefinition(loadAlertsStepDefinition);",
    ],
  ])(
    "adds workflows_extensions when a change touches %s",
    (_, file, content) => {
      const expanded = expandWithImplicitConsumers(
        new Set(),
        [file],
        createMockLog(),
        createChangedContent({ files: { [file]: content } })
      );

      expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
    }
  );

  it("adds workflows_extensions when a change deletes a step file", () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [stepFile],
      createMockLog(),
      createChangedContent({ filesWithMatchingChangedLines: [stepFile] })
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it("adds workflows_extensions when a change removes the last step registration from a file", () => {
    const file =
      "x-pack/platform/plugins/shared/context_engine/public/plugin.ts";
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [file],
      createMockLog(),
      createChangedContent({
        files: { [file]: "export class ContextEnginePlugin {}" },
        filesWithMatchingChangedLines: [file],
      })
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(true);
  });

  it("only matches changed lines in files that match the rule paths", () => {
    const changedContent = createChangedContent({
      filesWithMatchingChangedLines: [
        "src/platform/plugins/shared/foo/kibana.jsonc",
      ],
    });

    const expanded = expandWithImplicitConsumers(
      new Set(),
      ["src/platform/plugins/shared/foo/kibana.jsonc"],
      createMockLog(),
      changedContent
    );

    expect(expanded.has(WORKFLOWS_EXTENSIONS_MODULE)).toBe(false);
  });

  it("does not read changed content when the consumers are already affected", () => {
    const changedContent = createChangedContent({
      files: { [stepFile]: "createServerStepDefinition({" },
      filesWithMatchingChangedLines: [stepFile],
    });
    const affected = new Set([WORKFLOWS_EXTENSIONS_MODULE, "@kbn/core"]);

    const expanded = expandWithImplicitConsumers(
      affected,
      [stepFile],
      createMockLog(),
      changedContent
    );

    expect(expanded).toEqual(affected);
    expect(changedContent.readFile).not.toHaveBeenCalled();
    expect(
      changedContent.getFilesWithChangedLinesMatching
    ).not.toHaveBeenCalled();
  });

  it("does not read Jest tests or non-source files", () => {
    const changedContent = createChangedContent();

    expandWithImplicitConsumers(
      new Set(),
      [
        "x-pack/platform/plugins/shared/cases/server/workflows/steps/get_case.test.ts",
        "x-pack/platform/plugins/shared/cases/server/workflows/steps/README.md",
        "x-pack/platform/plugins/shared/cases/kibana.jsonc",
      ],
      createMockLog(),
      changedContent
    );

    expect(changedContent.readFile).not.toHaveBeenCalled();
    expect(
      changedContent.getFilesWithChangedLinesMatching
    ).not.toHaveBeenCalled();
  });
});

describe("expandWithImplicitConsumers — saved object types", () => {
  const CORE_MODULE = "@kbn/core";

  it.each([
    "src/platform/plugins/shared/dashboard/server/dashboard_saved_object/dashboard_saved_object.ts",
    "x-pack/platform/plugins/shared/cases/server/saved_object_types/cases/mappings.ts",
    "x-pack/platform/plugins/shared/fleet/server/saved_objects/index.ts",
  ])("adds core when a change touches %s", (file) => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [file],
      createMockLog(),
      createChangedContent()
    );

    expect(expanded.has(CORE_MODULE)).toBe(true);
  });

  it.each([
    [
      "a saved object type definition",
      "x-pack/solutions/observability/plugins/apm/server/lib/rum/rum_policy_service.ts",
      "export const rumPolicyType: SavedObjectsType = {",
    ],
    [
      "a saved object type registration",
      "x-pack/solutions/security/plugins/security_solution/server/plugin.ts",
      "core.savedObjects.registerType(entityEngineDescriptorType);",
    ],
    [
      "a saved object type registration on the setup contract",
      "src/platform/plugins/shared/files/server/file_service/file_service_factory.ts",
      "savedObjectsSetup.registerType<FileMetadata<{}>>(fileObjectType);",
    ],
    [
      "a model version adding mappings",
      "src/platform/packages/shared/content-management/favorites/favorites_server/src/favorites_saved_object.ts",
      "changes: [{ type: 'mappings_addition', addedMappings: { favoriteMetadata: {} } }]",
    ],
  ])("adds core when a change touches %s", (_, file, content) => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [file],
      createMockLog(),
      createChangedContent({ files: { [file]: content } })
    );

    expect(expanded.has(CORE_MODULE)).toBe(true);
  });

  it("adds core when a change removes a saved object type registration", () => {
    const file =
      "x-pack/solutions/security/plugins/security_solution/server/plugin.ts";
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [file],
      createMockLog(),
      createChangedContent({
        files: { [file]: "export class Plugin {}" },
        filesWithMatchingChangedLines: [file],
      })
    );

    expect(expanded.has(CORE_MODULE)).toBe(true);
  });

  it.each([
    [
      "rule types",
      "x-pack/solutions/security/plugins/security_solution/server/plugin.ts",
      "plugins.alerting.registerType(securityRuleTypeWrapper(createEqlAlertType()));",
    ],
    [
      "connector types",
      "x-pack/platform/plugins/shared/stack_connectors/server/connector_types/index.ts",
      "actions.registerType(getSlackConnectorType());",
    ],
    [
      "agent builder attachment types",
      "x-pack/platform/plugins/shared/cases/server/agent_builder/index.ts",
      "attachments.registerType(caseAttachmentType);",
    ],
  ])(
    "does not add core when a change only registers %s",
    (_, file, content) => {
      const expanded = expandWithImplicitConsumers(
        new Set(),
        [file],
        createMockLog(),
        createChangedContent({ files: { [file]: content } })
      );

      expect(expanded.has(CORE_MODULE)).toBe(false);
    }
  );

  it("does not add core for unrelated server changes", () => {
    const file =
      "x-pack/platform/plugins/shared/alerting/server/routes/create_rule.ts";
    const expanded = expandWithImplicitConsumers(
      new Set(["@kbn/alerting-plugin"]),
      [file],
      createMockLog(),
      createChangedContent({
        files: { [file]: "export const createRuleRoute = () => {};" },
      })
    );

    expect(expanded.has(CORE_MODULE)).toBe(false);
  });

  it("does not add core for a public saved objects change", () => {
    const file =
      "src/platform/plugins/shared/saved_objects_management/public/lib/fetch_export_objects.ts";
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [file],
      createMockLog(),
      createChangedContent({
        files: { [file]: "export const fetchExportObjects = () => {};" },
      })
    );

    expect(expanded.has(CORE_MODULE)).toBe(false);
  });
});

describe("expandWithImplicitConsumers — ignored files", () => {
  it("adds no consumers for a Jest-only change under an embeddables path", () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [
        "x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.test.ts",
      ],
      createMockLog()
    );

    expect(expanded).toEqual(new Set());
  });

  it("adds no consumers for a Jest-only change under a workflow triggers path", () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [
        "x-pack/platform/plugins/shared/alerting/common/workflows/triggers/alert_status_changed.test.ts",
      ],
      createMockLog()
    );

    expect(expanded).toEqual(new Set());
  });

  it("still adds consumers for a source change mixed with Jest-only changes", () => {
    const expanded = expandWithImplicitConsumers(
      new Set(),
      [
        "x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.test.ts",
        "x-pack/platform/plugins/shared/ml/public/embeddables/anomaly_charts.ts",
      ],
      createMockLog()
    );

    expect(expanded.has("@kbn/dashboard-plugin")).toBe(true);
  });
});
