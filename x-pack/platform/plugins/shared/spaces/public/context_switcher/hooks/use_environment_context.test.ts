/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { waitFor } from '@testing-library/react';

import type { CloudStart } from '@kbn/cloud-plugin/public';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';

import { renderHookWithQueryClient } from './render_hook_with_query_client.mock';
import { useEnvironmentContext } from './use_environment_context';

describe('useEnvironmentContext', () => {
  it('returns undefined when cloud is not provided', () => {
    const http = httpServiceMock.createStartContract();

    const { result } = renderHookWithQueryClient(() => useEnvironmentContext({ http }));

    expect(result.current).toBeUndefined();
  });

  it('returns deployment config for cloud deployments', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ resourceData: { deployment: { name: 'My Deployment' } } });
    const cloud = {
      isCloudEnabled: true,
      deploymentUrl: 'https://cloud.elastic.co/deployment/123',
      deploymentsUrl: 'https://cloud.elastic.co/deployments',
    } as CloudStart;

    const { result } = renderHookWithQueryClient(() => useEnvironmentContext({ cloud, http }));

    await waitFor(() => {
      expect(result.current?.name).toBe('My Deployment');
    });
    expect(result.current?.environmentType).toBe('deployment');
    expect(result.current?.submenuItems).toHaveLength(1);
    expect(result.current?.submenuItems[0]).toMatchObject({
      id: 'manage',
      label: 'Manage this deployment',
      href: 'https://cloud.elastic.co/deployment/123',
    });
    expect(result.current?.submenuFooterAction).toEqual([
      expect.objectContaining({
        id: 'viewAll',
        label: 'View all deployments',
        href: 'https://cloud.elastic.co/deployments',
      }),
    ]);
  });

  it('returns project config for serverless', () => {
    const http = httpServiceMock.createStartContract();
    const cloud = {
      isCloudEnabled: true,
      serverless: { projectName: 'My Project' },
      deploymentUrl: 'https://cloud.elastic.co/project/456',
      projectsUrl: 'https://cloud.elastic.co/projects',
    } as CloudStart;

    const { result } = renderHookWithQueryClient(() =>
      useEnvironmentContext({ cloud, http, isServerless: true })
    );

    expect(result.current?.environmentType).toBe('project');
    expect(result.current?.name).toBe('My Project');
    expect(result.current?.submenuItems[0]).toMatchObject({
      id: 'manage',
      label: 'Manage this project',
    });
    expect(result.current?.submenuItems).toHaveLength(1);
    expect(result.current?.submenuFooterAction).toEqual([
      expect.objectContaining({
        id: 'viewAll',
        label: 'View all projects',
        href: 'https://cloud.elastic.co/projects',
      }),
    ]);
  });

  it('lists the create action after "view all" in submenuFooterAction for deployments', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ resourceData: { deployment: { name: 'Dep' } } });
    const cloud = {
      isCloudEnabled: true,
      deploymentUrl: 'https://cloud.elastic.co/deployment/123',
      deploymentsUrl: 'https://cloud.elastic.co/deployments',
      createDeploymentUrl: 'https://cloud.elastic.co/deployments/create',
    } as CloudStart;

    const { result } = renderHookWithQueryClient(() => useEnvironmentContext({ cloud, http }));

    await waitFor(() => {
      expect(result.current?.submenuFooterAction).toEqual([
        expect.objectContaining({ id: 'viewAll', label: 'View all deployments' }),
        expect.objectContaining({
          id: 'createDeployment',
          label: 'Create deployment',
          href: 'https://cloud.elastic.co/deployments/create',
        }),
      ]);
    });
  });

  it('lists the create action after "view all" in submenuFooterAction for serverless', () => {
    const http = httpServiceMock.createStartContract();
    const cloud = {
      isCloudEnabled: true,
      serverless: { projectName: 'Proj' },
      deploymentUrl: 'https://cloud.elastic.co/project/456',
      projectsUrl: 'https://cloud.elastic.co/projects',
      createProjectUrl: 'https://cloud.elastic.co/projects/create',
    } as CloudStart;

    const { result } = renderHookWithQueryClient(() =>
      useEnvironmentContext({ cloud, http, isServerless: true })
    );

    expect(result.current?.submenuFooterAction).toEqual([
      expect.objectContaining({ id: 'viewAll', label: 'View all projects' }),
      expect.objectContaining({
        id: 'createProject',
        label: 'Create project',
        href: 'https://cloud.elastic.co/projects/create',
      }),
    ]);
  });

  it('has an empty submenuFooterAction when neither the "view all" nor the create URL is available', () => {
    const http = httpServiceMock.createStartContract();
    const cloud = {
      isCloudEnabled: true,
      serverless: { projectName: 'Proj' },
      deploymentUrl: 'https://cloud.elastic.co/project/456',
    } as CloudStart;

    const { result } = renderHookWithQueryClient(() =>
      useEnvironmentContext({ cloud, http, isServerless: true })
    );

    expect(result.current?.submenuFooterAction).toEqual([]);
  });
});
