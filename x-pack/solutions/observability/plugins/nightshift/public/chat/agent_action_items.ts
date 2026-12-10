/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AppHeaderActionItem } from '../components/app_header';
import type { LocalHarnessTask } from '../common/local_harness_instructions';

const talkLabel = i18n.translate('xpack.nightshift.agentAction.talk', {
  defaultMessage: 'Talk to Nightshift',
});
const copyLabel = i18n.translate('xpack.nightshift.agentAction.copy', {
  defaultMessage: 'Copy instructions to local harness',
});
const unavailable = i18n.translate('xpack.nightshift.agentAction.unavailable', {
  defaultMessage: 'Agent Builder is not available here',
});

/** The two choices of a magic button in the page header's menu. */
export const agentActionItems = ({
  id,
  message,
  ask,
  copy,
  topic,
}: {
  /** Prefix for the item ids and test ids. */
  id: string;
  message: string;
  /** Undefined when Agent Builder is not available. */
  ask?: (message: string) => unknown;
  copy: (message: string, topic?: LocalHarnessTask) => void;
  topic?: LocalHarnessTask;
}): AppHeaderActionItem[] => [
  {
    id: `${id}Talk`,
    label: talkLabel,
    iconType: 'productAgent',
    testId: `${id}Talk`,
    disabled: !ask,
    disabledReason: unavailable,
    onClick: () => {
      ask?.(message);
    },
  },
  {
    id: `${id}Copy`,
    label: copyLabel,
    iconType: 'copy',
    testId: `${id}Copy`,
    onClick: () => copy(message, topic),
  },
];
