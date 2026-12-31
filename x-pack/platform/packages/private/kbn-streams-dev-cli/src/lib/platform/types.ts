/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { DevSettings } from '../../config/settings';
import type { Kubectl } from '../kubernetes/kubectl';
import type { StateStore } from '../state/state_store';

/** What every piece of the local platform needs to do its work. */
export interface PlatformContext {
  readonly settings: DevSettings;
  readonly targetId: string;
  readonly kubectl: Kubectl;
  readonly state: StateStore;
  readonly log: ToolingLog;
}

export type CheckState = 'ok' | 'missing' | 'warning';

/** One line of the status report. */
export interface CheckResult {
  state: CheckState;
  label: string;
  /** Where it runs, which version, which port: shown with --verbose. */
  detail?: string;
  /** What to run or change when the state is not `ok`. */
  fix?: string;
}

/**
 * One piece of ECP that a kind cluster lacks and the CLI provides. `ensure` is idempotent:
 * `setup` calls it every time and it only changes what differs.
 */
export interface PlatformComponent {
  /** Short name used in progress output. */
  readonly name: string;
  ensure(): Promise<void>;
  check(): Promise<CheckResult>;
  /** Undoes `ensure`. Optional because some pieces are harmless to leave behind. */
  remove?(): Promise<void>;
}
