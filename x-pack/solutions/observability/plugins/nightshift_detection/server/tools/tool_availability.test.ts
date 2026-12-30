/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AvailabilityContext } from '@kbn/agent-builder-server/availability';
import { createNightshiftSpaceGate } from '@kbn/nightshift-shared';
import { createToolAvailability } from './tool_availability';

const contextOf = (spaceId: string): AvailabilityContext => ({ spaceId }) as AvailabilityContext;

const setup = (reason?: 'license') => {
  const getUnavailableReason = jest.fn().mockResolvedValue(reason);
  const logger = { warn: jest.fn() };
  const spaceGate = createNightshiftSpaceGate();
  const availability = createToolAvailability({
    getAvailability: () => ({ getUnavailableReason }),
    spaceGate: () => spaceGate,
    logger,
  });
  return { availability, getUnavailableReason, logger };
};

describe('createToolAvailability', () => {
  it('is unavailable outside the default space, without checking the engine', async () => {
    const { availability, getUnavailableReason } = setup();

    expect(await availability.handler(contextOf('marketing'))).toEqual({
      status: 'unavailable',
      reason: expect.stringContaining('"default" space'),
    });
    expect(getUnavailableReason).not.toHaveBeenCalled();
  });

  it('is unavailable with the engine reason when a requirement is unmet', async () => {
    const { availability } = setup('license');

    expect(await availability.handler(contextOf('default'))).toEqual({
      status: 'unavailable',
      reason: expect.stringContaining('license'),
    });
  });

  it('is unavailable and logs the cause, without throwing, when the requirement check fails', async () => {
    const { availability, getUnavailableReason, logger } = setup();
    getUnavailableReason.mockRejectedValue(new Error('license lookup failed'));

    expect(await availability.handler(contextOf('default'))).toEqual({
      status: 'unavailable',
      reason: expect.stringContaining('could not check'),
    });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('license lookup failed'));
  });

  it('is available in the default space when every requirement is met', async () => {
    const { availability } = setup();

    expect(await availability.handler(contextOf('default'))).toEqual({ status: 'available' });
  });
});
