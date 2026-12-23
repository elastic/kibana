/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Design exploration only. Mocked state for the setup design stories: no fetching, no i18n and no
 * telemetry. The chosen design gets wired to `use_nightshift_setup.ts` and
 * `setup_checklist_model.ts`, and gets its i18n and EBT click tags then.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export type StepStatus = 'pending' | 'running' | 'done' | 'failed';

/** Where the automatic setup is. `before` is the view with the "Set up" button. */
export type SetupStage = 'before' | 'discovering' | 'generating' | 'finished' | 'failed';

export type AutoStepId = 'sources' | 'knowledge' | 'automation';

export interface AutoStep {
  id: AutoStepId;
  iconType: string;
  title: string;
  /** What the step does, shown before it has a result. */
  description: string;
  status: StepStatus;
  /** What happened or is happening. Unset before the setup starts. */
  detail?: string;
  /** A headline number for designs that show one. */
  stat?: string;
  statLabel?: string;
  link?: string;
}

export const SOURCES_FOUND = 12;

const SOURCES_DESCRIPTION =
  'Nightshift looks through the data in this cluster and creates a source for each one it finds.';
const KNOWLEDGE_DESCRIPTION =
  'It learns the services, dependencies and technologies behind each source.';
const AUTOMATION_DESCRIPTION =
  'It investigates high and critical significant events on its own. Lower severities stay manual.';

export const getAutoSteps = (stage: SetupStage): AutoStep[] => {
  const started = stage !== 'before';
  const sourcesDone = stage === 'generating' || stage === 'finished';

  return [
    {
      id: 'sources',
      iconType: 'database',
      title: 'Find your data sources',
      description: SOURCES_DESCRIPTION,
      status:
        stage === 'discovering'
          ? 'running'
          : stage === 'failed'
            ? 'failed'
            : sourcesDone
              ? 'done'
              : 'pending',
      detail:
        stage === 'discovering'
          ? 'Discovering sources…'
          : stage === 'failed'
            ? 'Could not read the data streams in this cluster.'
            : sourcesDone
              ? `${SOURCES_FOUND} sources created`
              : undefined,
      stat: sourcesDone ? String(SOURCES_FOUND) : undefined,
      statLabel: 'sources created',
      link: sourcesDone ? 'Open sources' : undefined,
    },
    {
      id: 'knowledge',
      iconType: 'sparkles',
      title: 'Generate knowledge indicators',
      description: KNOWLEDGE_DESCRIPTION,
      status: stage === 'generating' ? 'running' : stage === 'finished' ? 'done' : 'pending',
      detail:
        stage === 'generating'
          ? 'Generating…'
          : stage === 'finished'
            ? `Started for ${SOURCES_FOUND} sources. Follow it on the Sources page.`
            : undefined,
      stat: stage === 'finished' ? String(SOURCES_FOUND) : undefined,
      statLabel: 'sources learning',
      link: stage === 'finished' ? 'Follow progress' : undefined,
    },
    {
      id: 'automation',
      iconType: 'bolt',
      title: 'Investigate high and critical significant events',
      description: AUTOMATION_DESCRIPTION,
      // The automation is created in parallel with the discovery, so it is done almost at once.
      status: started ? 'done' : 'pending',
      detail: started ? 'Lower severities stay manual' : undefined,
      stat: started ? 'On' : undefined,
      statLabel: 'for high and critical',
      link: started ? 'Open automation' : undefined,
    },
  ];
};

export interface SimulatedSetup {
  stage: SetupStage;
  steps: AutoStep[];
  isRunning: boolean;
  doneCount: number;
  /** Starts the fake run: discovering, then generating, then finished. */
  start: () => void;
}

const STEP_DURATION_MS = 2200;

/** A fake setup run, so the stories show the move from "before" to "after" on a click. */
export const useSimulatedSetup = (initialStage: SetupStage): SimulatedSetup => {
  const [stage, setStage] = useState<SetupStage>(initialStage);
  const timers = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  // The story control picks the stage; a change there restarts from that stage.
  useEffect(() => {
    clearTimers();
    setStage(initialStage);
    return clearTimers;
  }, [initialStage, clearTimers]);

  const start = useCallback(() => {
    clearTimers();
    setStage('discovering');
    timers.current = [
      window.setTimeout(() => setStage('generating'), STEP_DURATION_MS),
      window.setTimeout(() => setStage('finished'), STEP_DURATION_MS * 2),
    ];
  }, [clearTimers]);

  const steps = getAutoSteps(stage);
  return {
    stage,
    steps,
    isRunning: stage === 'discovering' || stage === 'generating',
    doneCount: steps.filter(({ status }) => status === 'done').length,
    start,
  };
};

export interface MockConnector {
  id: string;
  name: string;
  enabled: boolean;
}

export type GithubScenario = 'none' | 'existing' | 'enabled';
export type SlackScenario = 'unavailable' | 'disconnected' | 'connected';

export interface MockConnections {
  github: {
    connectors: MockConnector[];
    toggle: (id: string) => void;
    /** Stands in for the create connector flyout: adds a connector that is already enabled. */
    create: () => void;
  };
  slack: {
    status: SlackScenario;
    hasAutomation: boolean;
    connect: () => void;
    createAutomation: () => void;
  };
  doneCount: number;
  totalCount: number;
}

const githubConnectors = (scenario: GithubScenario): MockConnector[] =>
  scenario === 'none'
    ? []
    : [
        { id: 'github-1', name: 'platform-github-readonly', enabled: scenario === 'enabled' },
        { id: 'github-2', name: 'sre-github', enabled: false },
      ];

export const useMockConnections = ({
  github,
  slack,
}: {
  github: GithubScenario;
  slack: SlackScenario;
}): MockConnections => {
  const [connectors, setConnectors] = useState<MockConnector[]>(() => githubConnectors(github));
  const [slackStatus, setSlackStatus] = useState<SlackScenario>(slack);
  const [hasAutomation, setHasAutomation] = useState(false);

  useEffect(() => setConnectors(githubConnectors(github)), [github]);
  useEffect(() => {
    setSlackStatus(slack);
    setHasAutomation(false);
  }, [slack]);

  const githubDone = connectors.some(({ enabled }) => enabled);
  const slackDone = slackStatus === 'connected' && hasAutomation;

  return {
    github: {
      connectors,
      toggle: (id) =>
        setConnectors((current) =>
          current.map((connector) =>
            connector.id === id ? { ...connector, enabled: !connector.enabled } : connector
          )
        ),
      create: () =>
        setConnectors((current) => [
          ...current,
          { id: `github-new-${current.length}`, name: 'GitHub', enabled: true },
        ]),
    },
    slack: {
      status: slackStatus,
      hasAutomation,
      connect: () => setSlackStatus('connected'),
      createAutomation: () => setHasAutomation(true),
    },
    doneCount: Number(githubDone) + Number(slackDone),
    totalCount: 2,
  };
};

/** What every design gets, so the three can be compared on the same state. */
export interface SetupDesignProps {
  setup: SimulatedSetup;
  connections: MockConnections;
  /** Why the user cannot start the setup, such as a missing privilege. */
  blockedReason?: string;
}
