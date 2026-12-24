/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import type { ChromeStart } from '@kbn/core/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { registerAutoAttach } from './auto_attach';
import { alertAttachmentConverter } from '../../alert_attachment_converter';
import type { FocusedEpisode } from '../../types';

export const registerAlertAutoAttach = ({
  agentBuilder,
  chrome,
  secondaryAppId$,
  focusedEpisode$,
}: {
  agentBuilder: AgentBuilderPluginStart;
  chrome: ChromeStart;
  secondaryAppId$?: Observable<string | null>;
  focusedEpisode$: Observable<FocusedEpisode | undefined>;
}): (() => void) =>
  registerAutoAttach({
    agentBuilder,
    chrome,
    secondaryAppId$,
    focusedItem$: focusedEpisode$,
    converter: alertAttachmentConverter,
  });
