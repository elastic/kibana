/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import type {
  ComposeDiscoverAction,
  ComposeDiscoverState,
  CustomRecoveryRenderProps,
} from '../types';
import type { RuleFormServices } from '../../../form/contexts/rule_form_context';

export type BuilderState = unknown;

/** `origin: 'init'` marks a programmatic seed. Dirty-tracking callers must not treat it as a user edit. */
export interface BuilderStateUpdateOptions {
  origin?: 'init';
}

export interface BuilderStateProps<TState = BuilderState> {
  builderState: TState;
  setBuilderState: (state: TState, options?: BuilderStateUpdateOptions) => void;
  /**
   * Seeds builder state without marking the flyout dirty. Call only from a
   * mount-time effect — user edits must use `setBuilderState`.
   */
  initBuilderState: (state: TState) => void;
}

export interface RuleBuilderStepProps<TState = BuilderState> extends BuilderStateProps<TState> {
  state: ComposeDiscoverState;
  dispatch: React.Dispatch<ComposeDiscoverAction>;
  services: RuleFormServices;
}

export interface RuleBuilderRecoveryStepProps<TState = BuilderState>
  extends CustomRecoveryRenderProps, BuilderStateProps<TState> {}

export interface RuleBuilderParseStateArgs {
  query: string;
  recoveryQuery?: string;
  timeField?: string;
}

export interface RuleBuilderCreateOption {
  title: string;
  description: string;
  iconType: string;
  order: number;
  flyoutTitle: string;
  dataTestSubj: string;
}

export interface RuleBuilderDefinition<TState = BuilderState> {
  type: string;
  stepTitle: string;
  createOption?: RuleBuilderCreateOption;
  createDefaultState: () => TState;
  renderStep: (props: RuleBuilderStepProps<TState>) => React.ReactNode;
  renderRecoveryStep: (props: RuleBuilderRecoveryStepProps<TState>) => React.ReactNode;
  validate?: (state: ComposeDiscoverState, builderState?: TState) => boolean;
  parseState: (args: RuleBuilderParseStateArgs) => TState | null;
  seedFromQuery?: (initialQuery: string) => TState | null;
  clearRecovery?: (state: TState) => TState;
}
