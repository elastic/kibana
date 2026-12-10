/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useState } from 'react';
import useMountedState from 'react-use/lib/useMountedState';
import { formatAgentBuilderErrorMessage } from '@kbn/agent-builder-browser';
import { useIsThreadsEnabled } from '../../../../hooks/threads/use_is_threads_enabled';
import { useToasts } from '../../../../hooks/use_toasts';
import { parseSlashCommand } from './parse_slash_command';
import type { SlashCommandDescriptor } from './types';
import { useThreadCommand, useThreadCommandDescriptor } from './use_thread_command';

export interface RunSlashCommandCallbacks {
  readonly onBeforeRun: () => void;
  readonly onRestore: (content: string) => void;
}

export interface UseSlashCommandsResult {
  readonly runSlashCommand: (content: string, callbacks: RunSlashCommandCallbacks) => boolean;
  readonly isRunningSlashCommand: boolean;
}

export const useSlashCommandDescriptors = (): readonly SlashCommandDescriptor[] => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const threadCommand = useThreadCommandDescriptor();

  return useMemo(
    () => (isThreadsEnabled ? [threadCommand] : []),
    [isThreadsEnabled, threadCommand]
  );
};

export const useSlashCommands = (): UseSlashCommandsResult => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const threadCommand = useThreadCommand();
  const { addErrorToast } = useToasts();
  const [isRunningSlashCommand, setIsRunningSlashCommand] = useState(false);
  const isMounted = useMountedState();

  const commands = isThreadsEnabled ? [threadCommand] : [];

  const runSlashCommand = (
    content: string,
    { onBeforeRun, onRestore }: RunSlashCommandCallbacks
  ): boolean => {
    const parsed = parseSlashCommand(content, commands);
    if (!parsed) {
      return false;
    }

    const { command, args } = parsed;
    if (command.unavailableReason) {
      addErrorToast(command.unavailableReason);
      return true;
    }

    onBeforeRun();
    setIsRunningSlashCommand(true);

    const execute = async (): Promise<void> => {
      try {
        await command.run(args);
      } catch (commandError: unknown) {
        onRestore(content);
        addErrorToast({ title: formatAgentBuilderErrorMessage(commandError) });
      } finally {
        if (isMounted()) {
          setIsRunningSlashCommand(false);
        }
      }
    };

    void execute();
    return true;
  };

  return { runSlashCommand, isRunningSlashCommand };
};
