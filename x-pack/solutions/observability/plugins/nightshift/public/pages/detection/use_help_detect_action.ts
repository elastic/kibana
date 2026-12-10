/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AppHeaderAction } from '../../components/app_header';
import { agentActionItems } from '../../chat/agent_action_items';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';

/** What the header button asks the agent. */
export const HELP_DETECT_PROMPT = 'Help me detect problems';

/** The "Help me detect problems" header action: opens the agent. Undefined without an agent. */
export const useHelpDetectAction = (): AppHeaderAction => {
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  return {
    id: 'nightshiftDetectionHelp',
    label: i18n.translate('xpack.nightshift.detectionPage.helpDetect.label', {
      defaultMessage: 'Help me detect problems',
    }),
    iconType: 'sparkles',
    testId: 'nightshiftDetectionHelp',
    items: agentActionItems({
      id: 'nightshiftDetectionHelp',
      message: HELP_DETECT_PROMPT,
      ask,
      copy,
      topic: 'detections',
    }),
  };
};
