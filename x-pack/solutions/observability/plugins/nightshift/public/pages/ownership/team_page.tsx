/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Redirect, useLocation, useParams } from 'react-router-dom';
import { TEAMS_PATH, TEAM_FLYOUT_PARAM } from '../../common/ownership_urls';

/**
 * `/teams/:id`, from older links and bookmarks: a team opens as a flyout over the Teams list now,
 * so this lands there with that team open, keeping any other parameters and #evidence.
 */
export const TeamPage = () => {
  const { id } = useParams<{ id: string }>();
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  params.set(TEAM_FLYOUT_PARAM, id);
  return <Redirect to={{ pathname: TEAMS_PATH, search: params.toString(), hash }} />;
};
