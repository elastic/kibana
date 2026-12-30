/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Every workflow validation rule, keyed by its stable rule ID. A rule ID is the
 * machine-readable identity of a check: it is not translated and does not change when
 * the message is reworded, so quick fixes, telemetry and suppression can key off it.
 *
 * `owner` is the validator that emits the rule, `defaultSeverity` is a default an
 * emitter may override, and `values` documents the message's interpolation parameters
 * (not yet enforced at call sites).
 *
 * Adding a check means adding an entry here first: `WorkflowValidationRuleId` is
 * derived from these keys, so an unregistered rule ID does not compile.
 */
export interface WorkflowValidationRules {
  // -- yaml ---------------------------------------------------------------------
  yamlSyntaxError: {
    owner: 'yaml';
    defaultSeverity: 'error';
    values: { reason: string };
  };
  /**
   * The document parses but violates the workflow schema. `schema-refinement-validation`
   * emits it for the refinements JSON Schema can't express.
   */
  schemaViolation: {
    owner: 'yaml' | 'schema-refinement-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };

  // -- step names ---------------------------------------------------------------
  duplicateStepName: {
    owner: 'step-name-validation';
    defaultSeverity: 'error';
    values: { stepName: string; occurrences: number };
  };

  // -- graph --------------------------------------------------------------------
  /** The execution graph could not be built from the definition. */
  graphBuildError: {
    owner: 'graph-build-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };

  // -- variables ----------------------------------------------------------------
  /** A foreach item whose element type is only known at runtime. */
  foreachItemRuntimeType: {
    owner: 'variable-validation';
    defaultSeverity: 'warning';
    values: { description: string };
  };
  invalidVariablePath: {
    owner: 'variable-validation';
    defaultSeverity: 'error';
    values: { key: string };
  };
  variablePathParseError: {
    owner: 'variable-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };
  /** The variable resolves, but not to something valid in this position. */
  invalidVariableReference: {
    owner: 'variable-validation';
    defaultSeverity: 'error';
    values: { propertyPath: string };
  };
  /** Inference could not determine the variable's type. */
  unknownVariableType: {
    owner: 'variable-validation';
    defaultSeverity: 'warning';
    values: { propertyPath: string };
  };
  /** A `{% for %}` collection path that does not resolve to something iterable. */
  invalidCollectionPath: {
    owner: 'variable-validation';
    defaultSeverity: 'error';
    values: { collectionPath: string };
  };
  /** A foreach parameter that is not a usable collection. */
  invalidForeachParameter: {
    owner: 'variable-validation';
    defaultSeverity: 'warning';
    values: { reason: string };
  };
  // -- liquid templates ---------------------------------------------------------
  liquidSyntaxError: {
    owner: 'liquid-template-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };

  // -- connectors ---------------------------------------------------------------
  connectorNotFound: {
    owner: 'connector-id-validation';
    defaultSeverity: 'error';
    values: { displayName: string; id: string };
  };
  unsupportedConnectorAction: {
    owner: 'connector-capability-validation';
    defaultSeverity: 'warning';
    values: { action: string; connectorName: string };
  };
  missingSlackChannel: {
    owner: 'connector-capability-validation';
    defaultSeverity: 'warning';
    values: { connectorName: string };
  };
  unsupportedSlackChannel: {
    owner: 'connector-capability-validation';
    defaultSeverity: 'warning';
    values: { connectorName: string };
  };
  // -- service accounts ---------------------------------------------------------
  /** `settings.run_as` names a service account that does not exist. */
  serviceAccountNotFound: {
    owner: 'service-account-validation';
    defaultSeverity: 'error';
    values: { id: string };
  };
  /** `settings.run_as` names a service account that is disabled or cannot be assumed. */
  serviceAccountUnavailable: {
    owner: 'service-account-validation';
    defaultSeverity: 'warning';
    values: { name: string };
  };
  /** The service account directory failed unexpectedly while verifying `settings.run_as`. */
  serviceAccountLookupFailed: {
    owner: 'service-account-validation';
    defaultSeverity: 'warning';
    values: { id: string };
  };
  /** `settings.run_as` names a Run as mode (`owner`, `initiator`) that saving refuses. */
  runAsModeUnavailable: {
    owner: 'service-account-validation';
    defaultSeverity: 'error';
    values: { mode: string };
  };
  // -- step properties ----------------------------------------------------------
  invalidStepProperty: {
    owner: 'step-property-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };
  // -- workflow inputs ----------------------------------------------------------
  /** An input key the target workflow does not declare. */
  unknownInputKey: {
    owner: 'workflow-inputs-validation';
    defaultSeverity: 'warning';
    values: { inputName: string; workflowName: string };
  };
  /** An input value whose type does not match the declared input. */
  invalidInputType: {
    owner: 'workflow-inputs-validation';
    defaultSeverity: 'error';
    values: { inputName: string; expectedType: string; actualType: string };
  };
  missingRequiredInput: {
    owner: 'workflow-inputs-validation';
    defaultSeverity: 'error';
    values: { inputName: string; workflowName: string };
  };
  targetWorkflowNotFound: {
    owner: 'workflow-inputs-validation';
    defaultSeverity: 'error';
    values: { workflowId: string };
  };

  // -- workflow outputs ---------------------------------------------------------
  invalidWorkflowOutput: {
    owner: 'workflow-output-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };

  // -- if conditions ------------------------------------------------------------
  /** `=` used where `==` was meant. */
  invalidEqualityOperator: {
    owner: 'if-condition-validation';
    defaultSeverity: 'error';
    values: Record<string, never>;
  };
  /** An unsupported inequality operator. */
  invalidInequalityOperator: {
    owner: 'if-condition-validation';
    defaultSeverity: 'error';
    values: Record<string, never>;
  };
  /** Assignment used inside a condition. */
  invalidAssignmentOperator: {
    owner: 'if-condition-validation';
    defaultSeverity: 'error';
    values: Record<string, never>;
  };
  /** The condition is not parseable as KQL. */
  invalidIfConditionSyntax: {
    owner: 'if-condition-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };

  // -- trigger conditions -------------------------------------------------------
  invalidTriggerCondition: {
    owner: 'trigger-condition-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };

  // -- json schema defaults -----------------------------------------------------
  /** A declared default value does not satisfy its own property schema. */
  invalidDefaultValue: {
    owner: 'json-schema-default-validation';
    defaultSeverity: 'error';
    values: { propertyName: string; reason: string };
  };

  // -- json schema patterns -----------------------------------------------------
  /** A field `pattern` that the RE2 regex engine can't compile. */
  unsupportedPattern: {
    owner: 'json-schema-pattern-validation';
    defaultSeverity: 'warning';
    values: { reason: string };
  };

  // -- parallel -----------------------------------------------------------------
  /** A parallel step with no `concurrency` limit. */
  unboundedParallelFanOut: {
    owner: 'parallel-fan-out-validation';
    defaultSeverity: 'warning';
    values: { stepId: string };
  };
  /** A parallel step whose static list exceeds the default fan-out maximum. */
  parallelFanOutExceedsLimit: {
    owner: 'parallel-fan-out-validation';
    defaultSeverity: 'warning';
    values: { stepId: string; itemCount: number; maxFanOut: number };
  };
  // -- await executions ---------------------------------------------------------
  /** A `from-steps` entry naming a step that does not exist. */
  unknownAwaitedStep: {
    owner: 'await-executions-validation';
    defaultSeverity: 'error';
    values: { stepName: string };
  };
  /** A `from-steps` entry naming a step that has not finished when the await runs. */
  awaitedStepNotFinished: {
    owner: 'await-executions-validation';
    defaultSeverity: 'error';
    values: { stepName: string };
  };
  /** A `from-steps` entry naming a step with no `workflow.executeAsync` step in it. */
  awaitedStepStartsNoExecutions: {
    owner: 'await-executions-validation';
    defaultSeverity: 'error';
    values: { stepName: string };
  };

  // -- deprecations -------------------------------------------------------------
  deprecatedStepType: {
    owner: 'deprecated-step-validation';
    defaultSeverity: 'warning';
    values: { stepType: string };
  };
  ignoredFetcherSetting: {
    owner: 'deprecated-step-validation';
    defaultSeverity: 'warning';
    values: { stepName: string };
  };
  /** The workflow `settings.timezone`, which never had an effect. */
  ignoredTimezoneSetting: {
    owner: 'deprecated-step-validation';
    defaultSeverity: 'warning';
    values: Record<string, never>;
  };

  // -- step exposure ------------------------------------------------------------
  /** An `internal` step used in a workflow that isn't managed. */
  internalStepType: {
    owner: 'step-exposure-validation';
    defaultSeverity: 'warning';
    values: { stepType: string };
  };
  /** A `managed_only` step used in a workflow that isn't managed. */
  managedOnlyStepType: {
    owner: 'step-exposure-validation';
    defaultSeverity: 'error';
    values: { stepType: string };
  };

  // -- secrets ------------------------------------------------------------------
  /** A secret used outside the `with` of a step that can use secrets. */
  secretMisplaced: {
    owner: 'secret-validation';
    defaultSeverity: 'error';
    values: { stepTypes: string; place: string };
  };
  /** A secret used in a value marked with a YAML anchor, which an alias can repeat anywhere. */
  secretInAnchor: {
    owner: 'secret-validation';
    defaultSeverity: 'error';
    values: { place: string };
  };
  /** A secret transformed instead of written out as it is: a filter, an expression, a tag. */
  secretTransformed: {
    owner: 'secret-validation';
    defaultSeverity: 'error';
    values: { place: string };
  };
  /** A name that cannot be a secret's, as in `secrets.MyKey`. */
  invalidSecretName: {
    owner: 'secret-validation';
    defaultSeverity: 'error';
    values: { name: string; maxLength: number };
  };
  /** More secrets than a run can read. */
  tooManySecrets: {
    owner: 'secret-validation';
    defaultSeverity: 'error';
    values: { count: number; max: number };
  };
  /** A name that matches no secret of the space, checked only in the editor. */
  unknownSecret: {
    owner: 'secret-validation';
    defaultSeverity: 'warning';
    values: { name: string };
  };

  // -- es|ql --------------------------------------------------------------------
  /** A diagnostic forwarded from the ES|QL validator. */
  esqlDiagnostic: {
    owner: 'esql-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };
  /**
   * The ES|QL validator found no index, alias or data stream for a source. Kept
   * apart from `esqlDiagnostic` because the source can still exist where and
   * when the workflow runs, so callers like workflow generation may accept it.
   */
  esqlUnknownSource: {
    owner: 'esql-validation';
    defaultSeverity: 'error';
    values: { reason: string };
  };
}

/** The stable identity of a validation check. Never translated. */
export type WorkflowValidationRuleId = keyof WorkflowValidationRules;

/**
 * The validator that emits a rule. `yaml` covers diagnostics we do not author: the
 * `yaml` parser and the JSON Schema layer behind `monaco-yaml`.
 */
export type WorkflowValidationRuleOwner =
  WorkflowValidationRules[WorkflowValidationRuleId]['owner'];

interface WorkflowValidationRuleDefinition<K extends WorkflowValidationRuleId> {
  owner: WorkflowValidationRules[K]['owner'];
  defaultSeverity: WorkflowValidationRules[K]['defaultSeverity'];
}

/**
 * Runtime view of the registry. Mapped over `WorkflowValidationRuleId`, so omitting a
 * rule or misdeclaring its owner is a type error rather than a silent gap.
 */
export const WORKFLOW_VALIDATION_RULES: {
  [K in WorkflowValidationRuleId]: WorkflowValidationRuleDefinition<K>;
} = {
  yamlSyntaxError: { owner: 'yaml', defaultSeverity: 'error' },
  schemaViolation: { owner: 'yaml', defaultSeverity: 'error' },

  duplicateStepName: { owner: 'step-name-validation', defaultSeverity: 'error' },

  graphBuildError: { owner: 'graph-build-validation', defaultSeverity: 'error' },

  foreachItemRuntimeType: { owner: 'variable-validation', defaultSeverity: 'warning' },
  invalidVariablePath: { owner: 'variable-validation', defaultSeverity: 'error' },
  variablePathParseError: { owner: 'variable-validation', defaultSeverity: 'error' },
  invalidVariableReference: { owner: 'variable-validation', defaultSeverity: 'error' },
  unknownVariableType: { owner: 'variable-validation', defaultSeverity: 'warning' },
  invalidCollectionPath: { owner: 'variable-validation', defaultSeverity: 'error' },
  invalidForeachParameter: { owner: 'variable-validation', defaultSeverity: 'warning' },

  liquidSyntaxError: { owner: 'liquid-template-validation', defaultSeverity: 'error' },

  connectorNotFound: { owner: 'connector-id-validation', defaultSeverity: 'error' },
  unsupportedConnectorAction: {
    owner: 'connector-capability-validation',
    defaultSeverity: 'warning',
  },
  missingSlackChannel: { owner: 'connector-capability-validation', defaultSeverity: 'warning' },
  unsupportedSlackChannel: { owner: 'connector-capability-validation', defaultSeverity: 'warning' },

  serviceAccountNotFound: { owner: 'service-account-validation', defaultSeverity: 'error' },
  serviceAccountUnavailable: { owner: 'service-account-validation', defaultSeverity: 'warning' },
  serviceAccountLookupFailed: { owner: 'service-account-validation', defaultSeverity: 'warning' },
  runAsModeUnavailable: { owner: 'service-account-validation', defaultSeverity: 'error' },

  invalidStepProperty: { owner: 'step-property-validation', defaultSeverity: 'error' },

  unknownInputKey: { owner: 'workflow-inputs-validation', defaultSeverity: 'warning' },
  invalidInputType: { owner: 'workflow-inputs-validation', defaultSeverity: 'error' },
  missingRequiredInput: { owner: 'workflow-inputs-validation', defaultSeverity: 'error' },
  targetWorkflowNotFound: { owner: 'workflow-inputs-validation', defaultSeverity: 'error' },

  invalidWorkflowOutput: { owner: 'workflow-output-validation', defaultSeverity: 'error' },

  invalidEqualityOperator: { owner: 'if-condition-validation', defaultSeverity: 'error' },
  invalidInequalityOperator: { owner: 'if-condition-validation', defaultSeverity: 'error' },
  invalidAssignmentOperator: { owner: 'if-condition-validation', defaultSeverity: 'error' },
  invalidIfConditionSyntax: { owner: 'if-condition-validation', defaultSeverity: 'error' },

  invalidTriggerCondition: { owner: 'trigger-condition-validation', defaultSeverity: 'error' },

  invalidDefaultValue: { owner: 'json-schema-default-validation', defaultSeverity: 'error' },

  unsupportedPattern: { owner: 'json-schema-pattern-validation', defaultSeverity: 'warning' },

  unboundedParallelFanOut: { owner: 'parallel-fan-out-validation', defaultSeverity: 'warning' },
  parallelFanOutExceedsLimit: {
    owner: 'parallel-fan-out-validation',
    defaultSeverity: 'warning',
  },
  unknownAwaitedStep: { owner: 'await-executions-validation', defaultSeverity: 'error' },
  awaitedStepNotFinished: { owner: 'await-executions-validation', defaultSeverity: 'error' },
  awaitedStepStartsNoExecutions: {
    owner: 'await-executions-validation',
    defaultSeverity: 'error',
  },

  deprecatedStepType: { owner: 'deprecated-step-validation', defaultSeverity: 'warning' },
  ignoredFetcherSetting: { owner: 'deprecated-step-validation', defaultSeverity: 'warning' },
  ignoredTimezoneSetting: { owner: 'deprecated-step-validation', defaultSeverity: 'warning' },

  internalStepType: { owner: 'step-exposure-validation', defaultSeverity: 'warning' },
  managedOnlyStepType: { owner: 'step-exposure-validation', defaultSeverity: 'error' },

  secretMisplaced: { owner: 'secret-validation', defaultSeverity: 'error' },
  secretInAnchor: { owner: 'secret-validation', defaultSeverity: 'error' },
  secretTransformed: { owner: 'secret-validation', defaultSeverity: 'error' },
  invalidSecretName: { owner: 'secret-validation', defaultSeverity: 'error' },
  tooManySecrets: { owner: 'secret-validation', defaultSeverity: 'error' },
  unknownSecret: { owner: 'secret-validation', defaultSeverity: 'warning' },

  esqlDiagnostic: { owner: 'esql-validation', defaultSeverity: 'error' },
  esqlUnknownSource: { owner: 'esql-validation', defaultSeverity: 'error' },
};

/** Every registered rule ID, sorted. Stable ordering keeps the snapshot test readable. */
export const WORKFLOW_VALIDATION_RULE_IDS = (
  Object.keys(WORKFLOW_VALIDATION_RULES) as WorkflowValidationRuleId[]
).sort();

/** Narrow an arbitrary string to a registered rule ID. */
export function isWorkflowValidationRuleId(value: string): value is WorkflowValidationRuleId {
  return Object.hasOwn(WORKFLOW_VALIDATION_RULES, value);
}
