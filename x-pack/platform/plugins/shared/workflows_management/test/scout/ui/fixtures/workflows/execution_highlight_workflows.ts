/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Two triggers (the run is started manually), an `if` that takes its then-branch, where a failing
 * `http` step continues, and a step behind an `if:` guard that is false. Enabled, so it can be run.
 */
export const getExecutionHighlightWorkflowYaml = (name: string) => `
name: ${name}
enabled: true
description: Which parts of the graph a run lights up
triggers:
  - type: manual
  - type: scheduled
    with:
      every: 1d
steps:
  - name: decide
    type: if
    condition: "\${{ true }}"
    steps:
      - name: failing_http
        type: http
        with:
          url: http://127.0.0.1:1/unreachable
          method: GET
        on-failure:
          continue: true
    else:
      - name: else_log
        type: console
        with:
          message: "else branch"
  - name: guarded
    type: console
    if: "\${{ false }}"
    with:
      message: "never runs"
  - name: final_log
    type: console
    with:
      message: "final"
`;

/**
 * A failing `http` step with a fallback and `continue: true`, then a step after it. The run goes
 * on from the failed step (past the fallback), so only the edge leaving the step may light up as
 * the way into the next step. Enabled, so it can be run.
 */
export const getExecutionFallbackContinueWorkflowYaml = (name: string) => `
name: ${name}
enabled: true
description: Which edge a step with a fallback and continue lights up
triggers:
  - type: manual
steps:
  - name: flaky_http
    type: http
    with:
      url: http://127.0.0.1:1/unreachable
      method: GET
    on-failure:
      fallback:
        - name: fallback_log
          type: console
          with:
            message: "fallback ran"
      continue: true
  - name: after_flaky
    type: console
    with:
      message: "after the failed step"
`;
