/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Redirect, useParams } from 'react-router-dom';

import { appPaths } from '../../utils/app_paths';

/** Redirects a per-agent page that no longer exists to the agent page. */
export const DroppedAgentPageRedirect: React.FC = () => {
  const { agentId } = useParams<{ agentId: string }>();

  return <Redirect to={appPaths.agent.root({ agentId })} />;
};
