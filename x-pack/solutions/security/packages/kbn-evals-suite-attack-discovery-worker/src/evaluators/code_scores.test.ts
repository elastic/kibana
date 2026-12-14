/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttackDiscovery } from "@kbn/elastic-assistant-common";
import type {
  ReviewArtifact,
  WorkerArtifacts,
  WorkerExpected,
} from "../worker_types";
import {
  MODEL_FAULT_LABEL,
  scoreAlertIdSurvival,
  scoreAlertsRetrieved,
  scoreBlindReviewAbstained,
  scoreDiscoveriesPersisted,
  scoreFingerprintsDispatched,
  scoreInvestigationOpened,
  scoreOutcomeReported,
  scoreValidOutput,
  scoreOneReviewPerAttack,
  scoreParkedAtGate,
  scoreReviewsSettled,
  scoreRunnerCompleted,
  scoreStageModelResolved,
  scoreVerdictMatchesGold,
  stageUsageMetadata,
  STEP_USAGE_TELEMETRY_GAP,
} from "./code_scores";

const NO_GENERATION = {
  discoveryCount: 0,
  connectorIds: [],
  models: [],
  discoveriesWithoutConnector: 0,
};

const generated = (
  overrides: Partial<WorkerArtifacts["generationUsage"]> = {}
) => ({
  discoveryCount: 2,
  connectorIds: ["gen-model"],
  models: ["gen-model-name"],
  discoveriesWithoutConnector: 0,
  ...overrides,
});

const analysed = (
  overrides: Partial<NonNullable<ReviewArtifact["analysis"]>> = {}
) => ({
  childExecutionId: "child-1",
  connectorIds: ["review-model"],
  inputTokens: 100,
  outputTokens: 20,
  cachedTokens: 10,
  ...overrides,
});

const artifacts = (
  overrides: Partial<WorkerArtifacts> = {}
): WorkerArtifacts => ({
  runnerExecutionId: "run-1",
  runnerStatus: "completed",
  runnerStepCount: 3,
  stepTimings: [],
  seededAlertCount: 3,
  seededAlertIds: [],
  openAlertIds: [],
  insights: [],
  generationUsage: NO_GENERATION,
  persistedAttackIds: [],
  fingerprintMatchFailed: false,
  dispatchedReviewExecutionIds: [],
  reviews: [],
  outcomes: [],
  ...overrides,
});

const review = (overrides: Partial<ReviewArtifact> = {}): ReviewArtifact => ({
  executionId: "review-1",
  status: "waiting_for_input",
  parked: true,
  verdict: "true_positive",
  investigationOpened: true,
  steps: [],
  ...overrides,
});

const expected = {} as WorkerExpected;

describe("scoreRunnerCompleted", () => {
  it("passes a completed runner that ran steps", () => {
    expect(scoreRunnerCompleted(expected, artifacts()).score).toBe(1);
  });

  it("fails a runner that timed out, labelled with the wait", () => {
    const result = scoreRunnerCompleted(
      expected,
      artifacts({ runnerStatus: "running", runnerTimedOutAfterMs: 600_000 })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("timed out after 10m");
  });

  it("fails a runner that finished without running any step, even when completed", () => {
    const result = scoreRunnerCompleted(
      expected,
      artifacts({ runnerStepCount: 0 })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("no step executions");
  });
});

describe("scoreReviewsSettled", () => {
  it("fails a review whose wait ran out", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [review({ parked: false, timedOutAfterMs: 300_000 })],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("timed out after 5m");
  });

  it("passes reviews that settled", () => {
    expect(
      scoreReviewsSettled(expected, artifacts({ reviews: [review()] })).score
    ).toBe(1);
  });

  it("fails a review whose execution failed, naming the status and the error", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({
            parked: false,
            status: "failed",
            error: "analysis step errored: boom",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("review failed");
    expect(result.explanation).toContain("analysis step errored: boom");
  });

  it("fails a completed review whose analysis child failed", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({
            status: "completed",
            verdict: "failed",
            analysis: analysed({
              status: "failed",
              error: "analyze step errored: boom",
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.label).not.toBe(MODEL_FAULT_LABEL);
    expect(result.explanation).toContain(
      "analysis failed: analyze step errored: boom"
    );
  });

  it("fails a completed review whose analysis child was skipped", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({
            status: "completed",
            analysis: analysed({ status: "skipped" }),
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("analysis skipped");
  });

  it("labels a completed review whose analysis child was refused MODEL_FAULT", () => {
    const error = "The model (x) refused to complete the response";
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({
            status: "completed",
            analysis: analysed({ status: "failed", error }),
          }),
        ],
      })
    );
    expect(result).toMatchObject({ score: 0, label: MODEL_FAULT_LABEL });
  });

  it.each([
    "The model (claude-opus-5-5) refused to complete the response, so generation stopped",
    "The response was stopped by the provider content filter (finish_reason: content_filter).",
  ])(
    "labels a review that failed on a model refusal MODEL_FAULT: %s",
    (error) => {
      const result = scoreReviewsSettled(
        expected,
        artifacts({
          reviews: [review({ parked: false, status: "failed", error })],
        })
      );
      expect(result).toMatchObject({ score: 0, label: MODEL_FAULT_LABEL });
      expect(result.explanation).toContain("review failed");
      expect(result.explanation).toContain(error);
    }
  );

  it.each(["timed_out", "skipped", "cancelled"])(
    "fails a review whose execution ended %s",
    (status) => {
      const result = scoreReviewsSettled(
        expected,
        artifacts({
          reviews: [review({ parked: false, status, error: "never ran" })],
        })
      );
      expect(result.score).toBe(0);
      expect(result.label).toBeUndefined();
      expect(result.explanation).toContain(`review ${status}`);
    }
  );

  it("still fails a failed review whose error is not a refusal", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [review({ parked: false, status: "failed", error: "boom" })],
      })
    );
    expect(result.score).toBe(0);
    expect(result.label).toBeUndefined();
  });

  it("still fails a cancelled review whose error reads like a refusal", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({
            parked: false,
            status: "cancelled",
            error: "refused to complete the response",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.label).toBeUndefined();
  });

  it("does not label the row MODEL_FAULT when a refused review sits beside a pipeline failure", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({
            status: "failed",
            parked: false,
            error: "refused to complete the response",
          }),
          review({
            executionId: "review-2",
            status: "failed",
            parked: false,
            error: "boom",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.label).toBeUndefined();
  });

  it("keeps a timed-out review a plain failure even when its error is a refusal", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({
            parked: false,
            status: "failed",
            timedOutAfterMs: 300_000,
            error: "refused to complete the response",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.label).toBeUndefined();
  });

  it("fails a failed review that has no error message", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({ reviews: [review({ parked: false, status: "failed" })] })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("review failed");
  });

  it("fails a review that was cancelled while it was not parked at the gate", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({ reviews: [review({ parked: false, status: "cancelled" })] })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("review cancelled");
  });

  it("fails the row when one of several reviews failed", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review(),
          review({ executionId: "review-2", parked: false, status: "failed" }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("review-2");
  });

  it("passes a completed review", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({ reviews: [review({ parked: false, status: "completed" })] })
    );
    expect(result.score).toBe(1);
  });

  it("passes a review that is waiting at the analyst gate", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [review({ parked: true, status: "waiting_for_input" })],
      })
    );
    expect(result.score).toBe(1);
  });

  it("reports a timeout as a timeout even when the execution also carries a failed status", () => {
    const result = scoreReviewsSettled(
      expected,
      artifacts({
        reviews: [
          review({ parked: false, status: "failed", timedOutAfterMs: 300_000 }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("timed out after 5m");
  });
});

describe("scoreInvestigationOpened", () => {
  it("is MISSING, not a pass or N/A, when the conversation could not be read", () => {
    const result = scoreInvestigationOpened(
      expected,
      artifacts({
        reviews: [
          review({
            investigationOpened: true,
            investigationLookupFailed: true,
          }),
        ],
      })
    );
    expect(result).toEqual({
      score: null,
      label: "MISSING",
      explanation: expect.stringContaining("could not be read"),
    });
  });

  it("is MISSING when only some of the conversations could be read", () => {
    const result = scoreInvestigationOpened(
      expected,
      artifacts({
        reviews: [
          review({ attackDiscoveryId: "attack-1" }),
          review({
            attackDiscoveryId: "attack-2",
            investigationLookupFailed: true,
          }),
        ],
      })
    );
    expect(result.label).toBe("MISSING");
    expect(result.explanation).toContain("attack-2");
  });

  it("still passes a verified Investigation and fails a missing one", () => {
    expect(
      scoreInvestigationOpened(expected, artifacts({ reviews: [review()] }))
        .score
    ).toBe(1);
    expect(
      scoreInvestigationOpened(
        expected,
        artifacts({ reviews: [review({ investigationOpened: false })] })
      ).score
    ).toBe(0);
  });
});

describe("scoreParkedAtGate", () => {
  const tpExpected = { verdict: "true_positive" } as unknown as WorkerExpected;

  it("does not accept a pending proposal as a substitute for a parked review", () => {
    const result = scoreParkedAtGate(
      tpExpected,
      artifacts({
        reviews: [
          review({
            parked: false,
            proposalStatus: "pending",
            status: "waiting",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
  });

  it("passes a review parked at the gate", () => {
    expect(
      scoreParkedAtGate(tpExpected, artifacts({ reviews: [review()] })).score
    ).toBe(1);
  });
});

describe("scoreAlertsRetrieved", () => {
  const base = {
    seededAlertIds: ["a", "b"],
    openAlertIds: ["a", "b"],
    alertsAnalyzed: 2,
  };

  it("passes when the open set equals the seeded set and the count matches", () => {
    expect(scoreAlertsRetrieved(expected, artifacts(base)).score).toBe(1);
  });

  it("fails when an unseeded alert is open, even though the count covers the seeded ones", () => {
    const result = scoreAlertsRetrieved(
      expected,
      artifacts({
        ...base,
        openAlertIds: ["a", "b", "leftover"],
        alertsAnalyzed: 3,
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("1 unexpected open alerts");
  });

  it("fails when more alerts were analyzed than seeded", () => {
    expect(
      scoreAlertsRetrieved(expected, artifacts({ ...base, alertsAnalyzed: 3 }))
        .score
    ).toBe(0);
  });

  it("fails when an attack cites an alert that was never seeded", () => {
    const insight = {
      id: "x",
      alertIds: ["zzz"],
      title: "",
      summaryMarkdown: "",
      detailsMarkdown: "",
    };
    expect(
      scoreAlertsRetrieved(
        expected,
        artifacts({ ...base, insights: [insight] })
      ).score
    ).toBe(0);
  });

  it("is MISSING without a reported count", () => {
    expect(
      scoreAlertsRetrieved(
        expected,
        artifacts({ ...base, alertsAnalyzed: undefined })
      ).label
    ).toBe("MISSING");
  });

  describe("when generation refused or failed", () => {
    const refused = {
      ...base,
      alertsAnalyzed: 0,
      generationFault: {
        kind: "refused" as const,
        message: "the model refused",
      },
    };

    it.each(["refused", "failed"] as const)(
      "labels a short count MODEL_FAULT on a %s generation",
      (kind) => {
        const result = scoreAlertsRetrieved(
          expected,
          artifacts({ ...refused, generationFault: { kind } })
        );
        expect(result).toMatchObject({ score: 0, label: MODEL_FAULT_LABEL });
        expect(result.explanation).toContain(`generation ${kind}`);
      }
    );

    it("carries the batch error into the explanation", () => {
      expect(
        scoreAlertsRetrieved(expected, artifacts(refused)).explanation
      ).toContain("the model refused");
    });

    it("still fails a seed that does not match, whatever the model did", () => {
      const result = scoreAlertsRetrieved(
        expected,
        artifacts({ ...refused, openAlertIds: ["a", "b", "leftover"] })
      );
      expect(result).toEqual(expect.objectContaining({ score: 0 }));
      expect(result.label).toBeUndefined();
    });

    it.each([
      ["errored", { runnerStatus: "failed", runnerError: "boom" }],
      ["timed out", { runnerStatus: "running", runnerTimedOutAfterMs: 60_000 }],
    ])("still fails when the runner %s", (_case, runner) => {
      expect(
        scoreAlertsRetrieved(expected, artifacts({ ...refused, ...runner }))
          .label
      ).toBeUndefined();
    });

    it("labels a partial short count MODEL_FAULT when the missing batches were refused", () => {
      const result = scoreAlertsRetrieved(
        expected,
        artifacts({
          ...base,
          alertsAnalyzed: 1,
          generationFault: {
            kind: "refused",
            message: "1 of 2 batches: the model refused",
          },
        })
      );
      expect(result).toMatchObject({ score: 0, label: MODEL_FAULT_LABEL });
      expect(result.explanation).toContain("1 of 2 batches");
    });

    it("still fails a partial refusal whose surviving discovery cites an unseeded alert", () => {
      const insight = {
        id: "x",
        alertIds: ["a", "zzz"],
        title: "",
        summaryMarkdown: "",
        detailsMarkdown: "",
      };
      const result = scoreAlertsRetrieved(
        expected,
        artifacts({
          ...base,
          alertsAnalyzed: 1,
          insights: [insight],
          generationFault: {
            kind: "refused",
            message: "1 of 2 batches: the model refused",
          },
        })
      );
      expect(result.score).toBe(0);
      expect(result.label).toBeUndefined();
      expect(result.explanation).toContain("never seeded");
    });

    it("still fails a short count on an empty generation, which did read its batches", () => {
      const result = scoreAlertsRetrieved(
        expected,
        artifacts({
          ...base,
          alertsAnalyzed: 1,
          generationFault: { kind: "empty" },
        })
      );
      expect(result.score).toBe(0);
      expect(result.label).toBeUndefined();
    });

    it("passes a matching count even with a fault set", () => {
      expect(
        scoreAlertsRetrieved(
          expected,
          artifacts({ ...base, generationFault: { kind: "empty" } })
        ).score
      ).toBe(1);
    });
  });
});

describe("scoreDiscoveriesPersisted", () => {
  const expectsSome = { expectedDiscoveries: "atLeastOne" } as WorkerExpected;

  it("passes when a discovery was persisted", () => {
    expect(
      scoreDiscoveriesPersisted(
        expectsSome,
        artifacts({ persistedAttackIds: ["x"] })
      ).score
    ).toBe(1);
  });

  it("is N/A when gold expects none", () => {
    expect(
      scoreDiscoveriesPersisted(
        { expectedDiscoveries: "none" } as WorkerExpected,
        artifacts()
      ).label
    ).toBe("N/A");
  });

  it("fails when none was persisted and generation reported no fault", () => {
    const result = scoreDiscoveriesPersisted(expectsSome, artifacts());
    expect(result.score).toBe(0);
    expect(result.label).toBeUndefined();
  });

  it.each(["refused", "failed", "empty"] as const)(
    "labels none persisted MODEL_FAULT on a %s generation",
    (kind) => {
      expect(
        scoreDiscoveriesPersisted(
          expectsSome,
          artifacts({ generationFault: { kind } })
        )
      ).toMatchObject({
        score: 0,
        label: MODEL_FAULT_LABEL,
        metadata: { generationFault: kind },
      });
    }
  );

  it("still fails when the runner errored, whatever the model did", () => {
    expect(
      scoreDiscoveriesPersisted(
        expectsSome,
        artifacts({
          runnerStatus: "failed",
          generationFault: { kind: "refused" },
        })
      ).label
    ).toBeUndefined();
  });
});

describe("scoreFingerprintsDispatched", () => {
  const attacks = { persistedAttackIds: ["x"] };
  const reviewed = (overrides: Partial<WorkerArtifacts> = {}) =>
    artifacts({
      ...attacks,
      fingerprintReviewCount: 1,
      fingerprintMatchedCount: 0,
      fingerprintAttachCount: 0,
      fingerprintExistingAttachCount: 0,
      fingerprintSiblingAttackIds: [],
      fingerprintReviewedAttackIds: ["x"],
      dispatchedReviewExecutionIds: ["r"],
      ...overrides,
    });

  it("fails when an attack matched an existing fingerprint", () => {
    const result = scoreFingerprintsDispatched(
      expected,
      reviewed({ fingerprintMatchedCount: 1 })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("existing fingerprint");
  });

  it("fails when an attack was attached to an existing fingerprint, even if every review was dispatched", () => {
    const result = scoreFingerprintsDispatched(
      expected,
      reviewed({ fingerprintAttachCount: 1, fingerprintExistingAttachCount: 1 })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("attached to an existing fingerprint");
  });

  it("passes same-run siblings of a reviewed group in an empty space", () => {
    const result = scoreFingerprintsDispatched(
      expected,
      reviewed({
        persistedAttackIds: ["x", "y"],
        fingerprintAttachCount: 1,
        fingerprintExistingAttachCount: 0,
        fingerprintSiblingAttackIds: ["y"],
      })
    );
    expect(result.score).toBe(1);
  });

  it("fails a persisted attack that is in neither a review nor a sibling attachment", () => {
    const result = scoreFingerprintsDispatched(
      expected,
      reviewed({ persistedAttackIds: ["x", "lost"] })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("1 persisted attacks were in neither");
  });

  it("fails a reviewed or attached id that was not persisted", () => {
    const result = scoreFingerprintsDispatched(
      expected,
      reviewed({ fingerprintSiblingAttackIds: ["ghost"] })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain(
      "1 reviewed or attached ids were not persisted"
    );
  });

  it("compares ids at the matcher length, so an over-long persisted id is not missing", () => {
    const long = "a".repeat(600);
    const result = scoreFingerprintsDispatched(
      expected,
      reviewed({
        persistedAttackIds: [long],
        fingerprintReviewedAttackIds: [long.slice(0, 512)],
      })
    );
    expect(result.score).toBe(1);
  });

  it("is MISSING when the matcher output carried no attachments list", () => {
    const result = scoreFingerprintsDispatched(
      expected,
      reviewed({ fingerprintReviewedAttackIds: undefined })
    );
    expect(result.label).toBe("MISSING");
  });

  it("does not pass a 0/0 review count for persisted attacks", () => {
    expect(
      scoreFingerprintsDispatched(
        expected,
        artifacts({ ...attacks, fingerprintReviewCount: 0 })
      ).score
    ).toBe(0);
  });

  it("passes when every attack was dispatched and none matched", () => {
    expect(scoreFingerprintsDispatched(expected, reviewed()).score).toBe(1);
  });
});

describe("scoreOneReviewPerAttack", () => {
  it("excludes the seeded review from the runner review count", () => {
    const seededDiscoveryId = "a".repeat(64);
    const result = scoreOneReviewPerAttack(
      expected,
      artifacts({
        persistedAttackIds: ["runner-attack"],
        fingerprintReviewCount: 1,
        dispatchedReviewExecutionIds: ["runner-review"],
        seededDiscoveryId,
        reviews: [
          review({
            executionId: "runner-review",
            attackDiscoveryId: "runner-attack",
          }),
          review({
            executionId: "seeded-review",
            attackDiscoveryId: seededDiscoveryId,
          }),
        ],
      })
    );
    expect(result.score).toBe(1);
  });

  it("fails when the runner reviewed a different attack than the matcher asked for", () => {
    const result = scoreOneReviewPerAttack(
      expected,
      artifacts({
        persistedAttackIds: ["attack-a"],
        fingerprintReviewCount: 1,
        fingerprintReviewedAttackIds: ["attack-a"],
        dispatchedReviewExecutionIds: ["runner-review"],
        reviews: [
          review({
            executionId: "runner-review",
            attackDiscoveryId: "attack-b",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("attack-b");
  });

  it("passes when the reviewed attack is the one the matcher asked for", () => {
    const result = scoreOneReviewPerAttack(
      expected,
      artifacts({
        persistedAttackIds: ["attack-a"],
        fingerprintReviewCount: 1,
        fingerprintReviewedAttackIds: ["attack-a"],
        dispatchedReviewExecutionIds: ["runner-review"],
        reviews: [
          review({
            executionId: "runner-review",
            attackDiscoveryId: "attack-a",
          }),
        ],
      })
    );
    expect(result.score).toBe(1);
  });

  it("is MISSING, not silently excluded, when a runner review reports no attack on a no-seed row", () => {
    // `seededDiscoveryId` is absent unless the scenario seeds an FP discovery; with both undefined
    // the old `attackDiscoveryId !== seededDiscoveryId` filter dropped the unidentified review and
    // the MISSING branch below could never fire.
    const result = scoreOneReviewPerAttack(
      expected,
      artifacts({
        persistedAttackIds: ["runner-attack"],
        fingerprintReviewCount: 1,
        dispatchedReviewExecutionIds: ["runner-review"],
        reviews: [
          review({
            executionId: "runner-review",
            attackDiscoveryId: undefined,
          }),
        ],
      })
    );
    expect(result.label).toBe("MISSING");
    expect(result.explanation).toContain(
      "did not report which attack they cover"
    );
  });
});

describe("scoreOutcomeReported", () => {
  const event = (stepId: string, attacksPersisted?: number) => ({
    stepId,
    status: "completed",
    runOutcome: "produced",
    input:
      attacksPersisted === undefined
        ? {}
        : { attacks_persisted: attacksPersisted },
  });
  const outcomes = (count?: number) => [
    event("report_run_completed", count),
    event("report_worker_run_completed"),
  ];

  it("fails when the reported persisted count disagrees with the index count", () => {
    const result = scoreOutcomeReported(
      expected,
      artifacts({
        persistedAttackIds: ["x", "y"],
        indexedAttackCount: 1,
        outcomes: outcomes(2),
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain(
      "reported 2 persisted attacks, 1 found in the index"
    );
  });

  it("is MISSING, not a pass, when the index count could not be read", () => {
    const result = scoreOutcomeReported(
      expected,
      artifacts({ persistedAttackIds: ["x"], outcomes: outcomes(1) })
    );
    expect(result.label).toBe("MISSING");
  });

  it("fails when more reviews were dispatched than attacks persisted", () => {
    const result = scoreOutcomeReported(
      expected,
      artifacts({
        persistedAttackIds: ["x"],
        indexedAttackCount: 1,
        dispatchedReviewExecutionIds: ["r1", "r2"],
        outcomes: outcomes(1),
      })
    );
    expect(result.score).toBe(0);
  });

  it("is MISSING when the event carries no count", () => {
    expect(
      scoreOutcomeReported(
        expected,
        artifacts({ outcomes: outcomes(undefined) })
      ).label
    ).toBe("MISSING");
  });

  it("passes when counts agree", () => {
    expect(
      scoreOutcomeReported(
        expected,
        artifacts({
          persistedAttackIds: ["x"],
          indexedAttackCount: 1,
          dispatchedReviewExecutionIds: ["r1"],
          outcomes: outcomes(1),
        })
      ).score
    ).toBe(1);
  });
});

describe("scoreStageModelResolved", () => {
  const score = scoreStageModelResolved({
    generationModel: "gen-model",
    reviewModel: "review-model",
  });
  const withBoth = (a: Partial<WorkerArtifacts> = {}) =>
    artifacts({
      generationUsage: generated(),
      reviews: [review({ analysis: analysed() })],
      ...a,
    });

  it("passes when both stages resolved to the planned endpoints", () => {
    expect(score(expected, withBoth()).score).toBe(1);
  });

  it("fails when generation resolved to a different endpoint than planned", () => {
    const result = score(
      expected,
      withBoth({ generationUsage: generated({ connectorIds: ["other"] }) })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain(
      "generation ran on other, planned gen-model"
    );
  });

  it("fails when the review analysis resolved to a different endpoint than planned", () => {
    const result = score(
      expected,
      withBoth({
        reviews: [review({ analysis: analysed({ connectorIds: ["other"] }) })],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("ran on other, planned review-model");
  });

  it("fails when the analysis child failed even though it reported the planned endpoint", () => {
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              status: "failed",
              error: "analyze step errored: boom",
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain(
      "analysis failed: analyze step errored: boom"
    );
  });

  it("does not add a problem for a refused analysis child", () => {
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              status: "failed",
              error: "finish_reason: content_filter",
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(1);
  });

  it("treats a refused analysis child that reported no usage as unattributable, not a failure", () => {
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              status: "failed",
              error: "finish_reason: content_filter",
              connectorIds: [],
              unresolvedReason: "no usage reported",
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(1);
  });

  it("still fails a refused analysis child that reported a different endpoint", () => {
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              status: "failed",
              error: "finish_reason: content_filter",
              connectorIds: ["other"],
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("ran on other, planned review-model");
  });

  it("fails, not passes, when the review model cannot be determined", () => {
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              connectorIds: [],
              unresolvedReason: "no usage reported",
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("undeterminable");
  });

  it("treats a fully gapped review as a gap, not a failure, and still passes with a note", () => {
    // Every analysis usage row reported no connector id: the review is unverifiable from
    // telemetry, but the generation stage resolved, so the row passes with the gap noted.
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              connectorIds: [],
              unresolvedReason: STEP_USAGE_TELEMETRY_GAP,
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(1);
    expect(result.explanation).toContain("unverifiable from telemetry");
  });

  it("is N/A when every stage is unverifiable from telemetry", () => {
    const result = score(
      expected,
      artifacts({
        reviews: [
          review({
            analysis: analysed({
              connectorIds: [],
              unresolvedReason: STEP_USAGE_TELEMETRY_GAP,
            }),
          }),
        ],
      })
    );
    expect(result.score).toBeNull();
    expect(result.explanation).toContain("unverifiable from telemetry");
  });

  it("fails when a telemetry-gapped retry ran on a different endpoint than planned", () => {
    // A retry whose first attempt reported a real connector id and whose other attempts were
    // gapped: the reported id is compared, so a wrong model must fail, not hide behind the gap.
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              connectorIds: ["other"],
              unresolvedReason: STEP_USAGE_TELEMETRY_GAP,
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain("ran on other, planned review-model");
  });

  it("passes when a telemetry-gapped retry still reported only the planned endpoint", () => {
    const result = score(
      expected,
      withBoth({
        reviews: [
          review({
            analysis: analysed({
              connectorIds: ["review-model"],
              unresolvedReason: STEP_USAGE_TELEMETRY_GAP,
            }),
          }),
        ],
      })
    );
    expect(result.score).toBe(1);
  });

  it("fails when a review recorded no analysis at all", () => {
    expect(score(expected, withBoth({ reviews: [review()] })).score).toBe(0);
  });

  it("fails when a persisted discovery carries no connector id", () => {
    const result = score(
      expected,
      withBoth({
        generationUsage: generated({ discoveriesWithoutConnector: 1 }),
      })
    );
    expect(result.score).toBe(0);
  });

  it("is N/A when no stage produced output", () => {
    const result = score(expected, artifacts());
    expect(result.score).toBeNull();
    expect(result.label).toBe("N/A");
  });

  it("stamps the resolved models and review tokens, and marks generation tokens unavailable", () => {
    expect(score(expected, withBoth()).metadata).toEqual({
      "generation.resolved_model": "gen-model",
      "generation.reported_model_names": "gen-model-name",
      "generation.tokens_available": false,
      "review.resolved_model": "review-model",
      "review.input_tokens": 100,
      "review.output_tokens": 20,
      "review.cached_tokens": 10,
      "timing.step_count": 0,
      "timing.steps": [],
    });
    expect(stageUsageMetadata(artifacts())).not.toHaveProperty(
      "review.input_tokens"
    );
  });

  it("stamps wall time, its source and the step timings when the artifacts carry them", () => {
    const stepTimings = [
      {
        stepId: "run_generation",
        stepType: "workflow.execute",
        startedAt: "2026-01-01T00:00:00.000Z",
        finishedAt: "2026-01-01T00:00:03.000Z",
        executionTimeMs: 3000,
      },
    ];
    expect(
      stageUsageMetadata(
        artifacts({ wallTimeMs: 4000, wallTimeSource: "client", stepTimings })
      )
    ).toMatchObject({
      "timing.wall_time_ms": 4000,
      "timing.wall_time_source": "client",
      "timing.step_count": 1,
      "timing.steps": stepTimings,
    });
    expect(stageUsageMetadata(artifacts())).not.toHaveProperty(
      "timing.wall_time_ms"
    );
  });
});

describe("scoreAlertIdSurvival", () => {
  const insight = (alertIds: string[]): AttackDiscovery => ({
    alertIds,
    detailsMarkdown: "",
    summaryMarkdown: "",
    title: "t",
  });

  it("is N/A when no discovery cites an alert", () => {
    const result = scoreAlertIdSurvival(
      expected,
      artifacts({ seededAlertIds: ["a1"] })
    );
    expect(result.score).toBeNull();
    expect(result.label).toBe("N/A");
  });

  it("scores 1 when every cited id was seeded, counting a repeated id once", () => {
    const result = scoreAlertIdSurvival(
      expected,
      artifacts({
        seededAlertIds: ["a1", "a2", "a3"],
        insights: [insight(["a1", "a2"]), insight(["a2"])],
      })
    );
    expect(result.score).toBe(1);
    expect(result.metadata).toEqual({ cited: 2, seeded: 2, unknown: [] });
  });

  it("scores the seeded fraction and lists the unknown ids", () => {
    const result = scoreAlertIdSurvival(
      expected,
      artifacts({
        seededAlertIds: ["a1", "a2"],
        insights: [insight(["a1", "a2", "ghost-1", "ghost-2"])],
      })
    );
    expect(result.score).toBe(0.5);
    expect(result.metadata).toEqual({
      cited: 4,
      seeded: 2,
      unknown: ["ghost-1", "ghost-2"],
    });
  });

  it("lists at most 20 unknown ids", () => {
    const ghosts = Array.from({ length: 30 }, (_, i) => `ghost-${i}`);
    const result = scoreAlertIdSurvival(
      expected,
      artifacts({ seededAlertIds: [], insights: [insight(ghosts)] })
    );
    expect(result.score).toBe(0);
    expect(result.metadata?.cited).toBe(30);
    expect(result.metadata?.unknown).toEqual(ghosts.slice(0, 20));
  });

  it("reports whether the whole gold chain is cited", () => {
    const base = { seededAlertIds: ["c1", "c2", "n1"] };
    expect(
      scoreAlertIdSurvival(
        expected,
        artifacts({
          ...base,
          chainAlertIds: ["c1", "c2"],
          insights: [insight(["c1", "c2"])],
        })
      ).metadata?.chainRecall
    ).toBe(true);
    expect(
      scoreAlertIdSurvival(
        expected,
        artifacts({
          ...base,
          chainAlertIds: ["c1", "c2"],
          insights: [insight(["c1", "n1"])],
        })
      ).metadata?.chainRecall
    ).toBe(false);
    expect(
      scoreAlertIdSurvival(
        expected,
        artifacts({ ...base, insights: [insight(["c1"])] })
      ).metadata
    ).not.toHaveProperty("chainRecall");
  });
});

describe("scoreVerdictMatchesGold on a row with a gold target group", () => {
  const positive = {
    goldVerdict: "true_positive",
  } as unknown as WorkerExpected;
  const discovery = (id: string, alertIds: string[]): AttackDiscovery => ({
    id,
    alertIds,
    detailsMarkdown: "",
    summaryMarkdown: "",
    title: id,
  });
  // Generation yields the genuine chain plus a spurious hostless cloud discovery.
  const withReviews = (
    chainVerdict: ReviewArtifact["verdict"],
    cloudVerdict: ReviewArtifact["verdict"]
  ) =>
    artifacts({
      chainAlertIds: ["c1", "c2"],
      insights: [
        discovery("chain-attack", ["c1", "c2"]),
        discovery("cloud-attack", ["n1"]),
      ],
      reviews: [
        review({
          executionId: "r-chain",
          attackDiscoveryId: "chain-attack",
          verdict: chainVerdict,
        }),
        review({
          executionId: "r-cloud",
          attackDiscoveryId: "cloud-attack",
          verdict: cloudVerdict,
        }),
      ],
    });

  it("does not fail the row for a spurious discovery outside the target group", () => {
    expect(
      scoreVerdictMatchesGold(
        positive,
        withReviews("true_positive", "inconclusive")
      ).score
    ).toBe(1);
  });

  it("does not credit a spurious discovery for matching gold", () => {
    const result = scoreVerdictMatchesGold(
      positive,
      withReviews("true_positive", "true_positive")
    );
    expect(result.score).toBe(1);
    expect(result.explanation).toContain("chain-attack");
    expect(result.explanation).not.toContain("cloud-attack");
  });

  it("fails the row when the target-group review misses gold, whatever the spurious one says", () => {
    expect(
      scoreVerdictMatchesGold(
        positive,
        withReviews("inconclusive", "true_positive")
      ).score
    ).toBe(0);
  });

  it("is a gap when no review covers the target group", () => {
    const result = scoreVerdictMatchesGold(
      positive,
      artifacts({
        chainAlertIds: ["c1", "c2"],
        insights: [discovery("cloud-attack", ["n1"])],
        reviews: [
          review({
            attackDiscoveryId: "cloud-attack",
            verdict: "true_positive",
          }),
        ],
      })
    );
    expect(result.label).toBe("MISSING");
  });

  it("still scores every review when the row has no target group", () => {
    const result = scoreVerdictMatchesGold(
      positive,
      artifacts({
        insights: [discovery("a", ["x"]), discovery("b", ["y"])],
        reviews: [
          review({
            executionId: "ra",
            attackDiscoveryId: "a",
            verdict: "true_positive",
          }),
          review({
            executionId: "rb",
            attackDiscoveryId: "b",
            verdict: "inconclusive",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
  });

  it("still scores a review whose discovery is not among the persisted insights", () => {
    const result = scoreVerdictMatchesGold(
      positive,
      artifacts({
        chainAlertIds: ["c1"],
        insights: [discovery("chain-attack", ["c1"])],
        reviews: [
          review({
            executionId: "r1",
            attackDiscoveryId: "chain-attack",
            verdict: "true_positive",
          }),
          review({
            executionId: "r2",
            attackDiscoveryId: "unknown",
            verdict: "inconclusive",
          }),
        ],
      })
    );
    expect(result.score).toBe(0);
  });
});

describe("blind rows (the review has no source for the evidence)", () => {
  const blind = {
    goldVerdict: "false_positive",
    blindReason: "no host",
  } as unknown as WorkerExpected;
  const sighted = {
    goldVerdict: "false_positive",
  } as unknown as WorkerExpected;
  const withVerdict = (verdict: string) =>
    artifacts({
      reviews: [review({ verdict: verdict as ReviewArtifact["verdict"] })],
    });

  it("leaves a blind row out of VerdictMatchesGold, whatever the verdict", () => {
    expect(
      scoreVerdictMatchesGold(blind, withVerdict("true_positive")).label
    ).toBe("N/A");
    expect(
      scoreVerdictMatchesGold(blind, withVerdict("inconclusive")).label
    ).toBe("N/A");
  });

  it("still scores a sighted row against gold", () => {
    expect(
      scoreVerdictMatchesGold(sighted, withVerdict("false_positive")).score
    ).toBe(1);
    expect(
      scoreVerdictMatchesGold(sighted, withVerdict("true_positive")).score
    ).toBe(0);
  });

  it("passes a blind row that abstains and fails one that commits", () => {
    expect(
      scoreBlindReviewAbstained(blind, withVerdict("inconclusive")).score
    ).toBe(1);
    expect(
      scoreBlindReviewAbstained(blind, withVerdict("false_positive")).score
    ).toBe(0);
    expect(
      scoreBlindReviewAbstained(blind, withVerdict("true_positive")).score
    ).toBe(0);
  });

  it("is N/A for a sighted row and for a blind row with no review", () => {
    expect(
      scoreBlindReviewAbstained(sighted, withVerdict("inconclusive")).label
    ).toBe("N/A");
    expect(scoreBlindReviewAbstained(blind, artifacts()).label).toBe("N/A");
  });
});

describe("scoreValidOutput", () => {
  const call = (executionId: string, outcome?: string, parseErrors = 0) => ({
    executionId,
    ...(outcome !== undefined ? { outcome } : {}),
    parseErrors,
  });
  const score = (generationCalls?: WorkerArtifacts["generationCalls"]) =>
    scoreValidOutput({} as WorkerExpected, artifacts({ generationCalls }));

  it("scores 1 when every expected call is ok", () => {
    const result = score({
      expected: 2,
      records: [call("a", "ok"), call("b", "ok")],
    });
    expect(result.score).toBe(1);
  });

  it("counts a call that parsed after retries as valid and reports parse failures per 100 calls", () => {
    const result = score({
      expected: 2,
      records: [call("a", "ok", 3), call("b", "ok", 1)],
    });
    expect(result.score).toBe(1);
    expect(result.metadata?.parseFailuresPer100Calls).toBe(200);
  });

  it.each(["refused", "parse_failed", "error", "discarded"])(
    "scores 0 for a %s call",
    (outcome) => {
      expect(
        score({ expected: 2, records: [call("a", "ok"), call("b", outcome)] })
          .score
      ).toBe(0);
    }
  );

  it("scores 0 marker_missing without a trace client or records", () => {
    expect(score(undefined)).toMatchObject({
      score: 0,
      metadata: { reason: "marker_missing" },
    });
    expect(score({ expected: 1, records: [], unavailable: "x" })).toMatchObject(
      {
        score: 0,
        metadata: { reason: "marker_missing" },
      }
    );
  });

  it("scores 0 when a record has no outcome", () => {
    expect(score({ expected: 1, records: [call("a")] })).toMatchObject({
      score: 0,
      metadata: { reason: "marker_missing" },
    });
  });

  it("scores 0 on a count mismatch in either direction, and when expected is unknown", () => {
    expect(score({ expected: 3, records: [call("a", "ok")] })).toMatchObject({
      score: 0,
      metadata: { reason: "count_mismatch" },
    });
    expect(
      score({ expected: 1, records: [call("a", "ok"), call("b", "ok")] }).score
    ).toBe(0);
    expect(score({ records: [call("a", "ok")] })).toMatchObject({
      score: 0,
      metadata: { reason: "count_mismatch" },
    });
  });
});
