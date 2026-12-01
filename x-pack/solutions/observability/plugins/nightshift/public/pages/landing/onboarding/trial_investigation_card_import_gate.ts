/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

let importGate: Promise<void> = Promise.resolve();
let releaseImportGate: (() => void) | undefined;

/** Awaited by the trial card lazy import; resolved immediately outside tests that call hold. */
export function waitForTrialInvestigationCardImportGate(): Promise<void> {
  return importGate;
}

/** Hold the lazy card import so tests can assert the shimmer, then call the returned release. */
export function holdTrialInvestigationCardLoad(): () => void {
  importGate = new Promise((resolve) => {
    releaseImportGate = resolve;
  });
  return () => {
    releaseImportGate?.();
    importGate = Promise.resolve();
    releaseImportGate = undefined;
  };
}

/** Reset to an immediately-resolved gate (call from beforeEach). */
export function resetTrialInvestigationCardLoad(): void {
  importGate = Promise.resolve();
  releaseImportGate = undefined;
}
