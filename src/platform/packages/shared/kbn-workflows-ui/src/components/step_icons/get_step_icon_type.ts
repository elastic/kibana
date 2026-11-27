/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IconType } from '@elastic/eui';
import type { EuiIconType } from '@elastic/eui/src/components/icon/icon';
import { HardcodedIcons } from './hardcoded_icons';

/**
 * Accepts both YAML trigger types (`manual`) and execution pseudo-step ids
 * (`trigger_manual`) so the graph canvas and Actions menu share one map.
 */
export const getTriggerTypeIconType = (triggerType: string): EuiIconType => {
  const normalized = triggerType.startsWith('trigger_')
    ? triggerType.slice('trigger_'.length)
    : triggerType;

  switch (normalized) {
    case 'manual':
      return 'play';
    case 'alert':
      return 'warning';
    case 'document':
    case 'event':
      return 'document';
    case 'scheduled':
      return 'clock';
    default:
      return 'info';
  }
};

// Switch has good readability as it is
// eslint-disable-next-line complexity
export const getStepIconType = (type: string): IconType => {
  // Strip a leading dot so callers can pass the raw step/connector type
  // (e.g. ".slack", ".email") without a separate normalization step.
  const nodeType = type.startsWith('.') ? type.slice(1) : type;
  let iconType: IconType = 'info';

  switch (nodeType) {
    // built-in node types
    case 'http':
      iconType = 'globe';
      break;
    case 'console':
      iconType = 'commandLine';
      break;
    case 'data.set':
      iconType = 'database';
      break;
    case 'workflow.execute':
      iconType = HardcodedIcons['workflow.execute'];
      break;
    case 'workflow.executeAsync':
      iconType = HardcodedIcons['workflow.executeAsync'];
      break;
    case 'workflow.awaitExecutions':
      iconType = HardcodedIcons['workflow.awaitExecutions'];
      break;
    case 'workflow.output':
      iconType = HardcodedIcons['workflow.output'];
      break;
    case 'workflow.fail':
      iconType = HardcodedIcons['workflow.fail'];
      break;
    // `workflow` (bare base type) is handled in StepIcon's BASE_TYPE_AGGREGATE_ICONS.

    // trigger nodes
    case 'manual':
      iconType = HardcodedIcons.manual;
      break;
    case 'alert':
      iconType = HardcodedIcons.alert;
      break;
    case 'scheduled':
      iconType = HardcodedIcons.scheduled;
      break;

    // flow control nodes
    case 'wait':
      iconType = 'clock';
      break;
    case 'waitForInput':
      iconType = 'user';
      break;
    case 'waitForApproval':
      iconType = 'user';
      break;
    case 'enter-if':
    case 'exit-if':
    case 'enter-condition-branch':
    case 'exit-condition-branch':
    case 'if':
      iconType = 'branch';
      break;
    case 'if-branch':
      iconType = 'tokenBoolean';
      break;
    case 'enter-foreach':
    case 'foreach':
    case 'enter-while':
    case 'while':
      iconType = 'refresh';
      break;
    case 'section':
      iconType = 'grid';
      break;
    case 'foreach-iteration':
    case 'while-iteration':
      // Outline-style list icon — matches other tree-row EuiIcons (size m via StepIcon).
      // Avoid tokenNumber: filled token glyphs read too small next to logo/outline icons.
      iconType = 'list';
      break;
    case 'parallel':
    case 'enter-parallel':
    case 'exit-parallel':
    case 'parallel-branch':
      iconType = HardcodedIcons.parallel;
      break;
    case 'loop.break':
    case 'loop.continue':
    case 'loop-break':
    case 'loop-continue':
      iconType = 'controls';
      break;
    case 'switch':
    case 'enter-switch':
    case 'exit-switch':
    case 'enter-case-branch':
    case 'exit-case-branch':
    case 'enter-default-branch':
    case 'exit-default-branch':
      iconType = 'productStreamsWired';
      break;

    // connectors which use EUI icons
    case 'email':
      iconType = 'mail';
      break;
    case 'slack':
    case 'slack_api':
    case 'slack2':
      iconType = 'logoSlack';
      break;
    case 'inference':
      iconType = 'sparkles';
      break;

    // other connectors
    // will be handled by in getStackConnectorIcon

    default:
      if (nodeType.startsWith('elasticsearch')) {
        iconType = 'logoElasticsearch';
      } else if (nodeType.startsWith('kibana')) {
        iconType = 'logoKibana';
      } else {
        iconType = 'plugs';
      }
      break;
  }
  return iconType;
};
