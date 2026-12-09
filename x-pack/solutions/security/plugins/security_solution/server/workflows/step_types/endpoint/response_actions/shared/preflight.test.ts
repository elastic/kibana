/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { getEndpointAuthzInitialStateMock } from '../../../../../../common/endpoint/service/authz/mocks';
import { createMockEndpointAppContextService } from '../../../../../endpoint/mocks';
import { runResponseActionPreflight } from './preflight';
import type { ResponseActionRequirements } from './preflight';

const requirements = {
  license: 'platinum',
  privileges: [
    'canReadSecuritySolution',
    'canIsolateHost',
    'canAccessEndpointActionsLogManagement',
  ],
  productFeatures: [ProductFeatureSecurityKey.endpointResponseActions],
} as const satisfies ResponseActionRequirements;

describe('response action preflight', () => {
  describe('runResponseActionPreflight', () => {
    const request = httpServerMock.createKibanaRequest();
    let service: ReturnType<typeof createMockEndpointAppContextService>;

    beforeEach(() => {
      service = createMockEndpointAppContextService();
      jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(true);
      jest.spyOn(service.getProductFeaturesService(), 'isEnabled').mockReturnValue(true);
      service.getEndpointAuthz.mockResolvedValue(getEndpointAuthzInitialStateMock());
      jest.clearAllMocks();
    });

    it('should check license, tier and uncached privileges in order', async () => {
      const order: string[] = [];
      jest.mocked(service.getLicenseService().isPlatinumPlus).mockImplementation(() => {
        order.push('license');
        return true;
      });
      jest.mocked(service.getProductFeaturesService().isEnabled).mockImplementation(() => {
        order.push('tier');
        return true;
      });
      service.getEndpointAuthz.mockImplementation(async () => {
        order.push('privileges');
        return getEndpointAuthzInitialStateMock();
      });
      expect(await runResponseActionPreflight(service, request, requirements)).toEqual({
        kind: 'ready',
      });
      expect(order).toEqual(['license', 'tier', 'privileges']);
      expect(service.getEndpointAuthz).toHaveBeenCalledWith(request);
      expect(service.getProductFeaturesService().isEnabled).toHaveBeenCalledWith(
        ProductFeatureSecurityKey.endpointResponseActions
      );
    });

    it('should reject a license below Platinum before checking tier or privileges', async () => {
      jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(false);
      expect(await runResponseActionPreflight(service, request, requirements)).toMatchObject({
        kind: 'refused',
        error: {
          type: 'PermissionError',
          retryable: false,
          details: { code: 'LICENSE_INSUFFICIENT' },
          message:
            'This action requires an active Platinum or higher license. No action was created.',
        },
      });
      expect(service.getProductFeaturesService).not.toHaveBeenCalled();
      expect(service.getEndpointAuthz).not.toHaveBeenCalled();
    });

    it('should reject an unavailable tier before checking privileges', async () => {
      jest.mocked(service.getProductFeaturesService().isEnabled).mockReturnValue(false);
      expect(await runResponseActionPreflight(service, request, requirements)).toMatchObject({
        kind: 'refused',
        error: {
          type: 'PermissionError',
          retryable: false,
          details: { code: 'TIER_UNAVAILABLE' },
          message:
            "Response actions are not included in this deployment's product tier. No action was created.",
        },
      });
      expect(service.getEndpointAuthz).not.toHaveBeenCalled();
    });

    it.each([
      ['canReadSecuritySolution', 'Security (Read)'],
      ['canIsolateHost', 'Host Isolation (All)'],
      ['canAccessEndpointActionsLogManagement', 'Response Actions History (Read)'],
    ] as const)(
      'should reject the missing %s privilege with its label',
      async (privilege, label) => {
        service.getEndpointAuthz.mockResolvedValue(
          getEndpointAuthzInitialStateMock({ [privilege]: false })
        );
        expect(await runResponseActionPreflight(service, request, requirements)).toMatchObject({
          kind: 'refused',
          error: {
            type: 'PermissionError',
            retryable: false,
            details: { code: 'MISSING_PRIVILEGE', privilege },
            message: `The workflow run's user is missing the ${label} privilege. No action was created.`,
          },
        });
      }
    );

    it('should report the first missing privilege', async () => {
      service.getEndpointAuthz.mockResolvedValue(
        getEndpointAuthzInitialStateMock({
          canReadSecuritySolution: false,
          canIsolateHost: false,
          canAccessEndpointActionsLogManagement: false,
        })
      );
      expect(await runResponseActionPreflight(service, request, requirements)).toMatchObject({
        kind: 'refused',
        error: {
          details: { privilege: 'canReadSecuritySolution' },
        },
      });
    });

    it('should use the privilege key when no label is defined', async () => {
      service.getEndpointAuthz.mockResolvedValue(
        getEndpointAuthzInitialStateMock({ canAccessFleet: false })
      );
      expect(
        await runResponseActionPreflight(service, request, {
          ...requirements,
          privileges: ['canAccessFleet'],
        })
      ).toMatchObject({
        kind: 'refused',
        error: {
          details: { privilege: 'canAccessFleet' },
          message:
            "The workflow run's user is missing the canAccessFleet privilege. No action was created.",
        },
      });
    });

    it('should fail closed when product features are unconfigured', async () => {
      const error = new Error('Not configured');
      jest.mocked(service.getProductFeaturesService().isEnabled).mockImplementation(() => {
        throw error;
      });
      await expect(runResponseActionPreflight(service, request, requirements)).rejects.toBe(error);
      expect(service.getEndpointAuthz).not.toHaveBeenCalled();
    });

    it('should skip the tier check with no product feature requirements', async () => {
      expect(
        await runResponseActionPreflight(service, request, { ...requirements, productFeatures: [] })
      ).toEqual({ kind: 'ready' });
      expect(service.getProductFeaturesService).not.toHaveBeenCalled();
    });

    it('should accept any enabled required product feature', async () => {
      jest
        .mocked(service.getProductFeaturesService().isEnabled)
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(true);
      expect(
        await runResponseActionPreflight(service, request, {
          ...requirements,
          productFeatures: [
            ProductFeatureSecurityKey.endpointHostIsolation,
            ProductFeatureSecurityKey.endpointResponseActions,
          ],
        })
      ).toEqual({ kind: 'ready' });
    });

    describe('steps with no license requirement', () => {
      const releaseRequirements = {
        license: 'none',
        privileges: ['canReadSecuritySolution', 'canUnIsolateHost'],
        productFeatures: [ProductFeatureSecurityKey.endpointHostIsolation],
      } as const satisfies ResponseActionRequirements;

      it('should report the license as unreadable before the missing history privilege', async () => {
        jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(false);
        service.getEndpointAuthz.mockResolvedValue(
          getEndpointAuthzInitialStateMock({ canAccessEndpointActionsLogManagement: false })
        );
        expect(await runResponseActionPreflight(service, request, releaseRequirements)).toEqual({
          kind: 'ready',
          statusUnreadable: 'STATUS_UNREADABLE_LICENSE',
        });
        expect(service.getLicenseService().isPlatinumPlus).toHaveBeenCalledTimes(1);
        expect(service.getEndpointAuthz).toHaveBeenCalledTimes(1);
        expect(service.getProductFeaturesService().isEnabled).toHaveBeenCalledWith(
          ProductFeatureSecurityKey.endpointHostIsolation
        );
      });

      it('should report unreadable status without the history privilege on Platinum+', async () => {
        service.getEndpointAuthz.mockResolvedValue(
          getEndpointAuthzInitialStateMock({ canAccessEndpointActionsLogManagement: false })
        );
        expect(await runResponseActionPreflight(service, request, releaseRequirements)).toEqual({
          kind: 'ready',
          statusUnreadable: 'STATUS_UNREADABLE_FORBIDDEN',
        });
      });

      it('should be ready with no unreadable status when history is readable', async () => {
        expect(await runResponseActionPreflight(service, request, releaseRequirements)).toEqual({
          kind: 'ready',
        });
      });

      it('should still reject missing release privileges below Platinum with the isolation label', async () => {
        jest.mocked(service.getLicenseService().isPlatinumPlus).mockReturnValue(false);
        service.getEndpointAuthz.mockResolvedValue(
          getEndpointAuthzInitialStateMock({ canUnIsolateHost: false })
        );
        expect(
          await runResponseActionPreflight(service, request, releaseRequirements)
        ).toMatchObject({
          kind: 'refused',
          error: {
            type: 'PermissionError',
            retryable: false,
            details: { code: 'MISSING_PRIVILEGE', privilege: 'canUnIsolateHost' },
            message:
              "The workflow run's user is missing the Host Isolation (All) privilege. No action was created.",
          },
        });
      });
    });

    it('should propagate an authz exception before dispatch', async () => {
      const error = new Error('authz unavailable');
      service.getEndpointAuthz.mockRejectedValue(error);
      await expect(runResponseActionPreflight(service, request, requirements)).rejects.toBe(error);
    });
  });
});
