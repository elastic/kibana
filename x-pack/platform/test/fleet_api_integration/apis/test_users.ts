/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecurityService } from '@kbn/ftr-common-functional-services';

export const testUsers: {
  [rollName: string]: {
    username: string;
    password: string;
    permissions?: any;
    // Elasticsearch privileges of the role, for users that need more than Kibana feature access.
    elasticsearch?: { cluster?: string[] };
  };
} = {
  fleet_all_int_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all',
    password: 'changeme',
  },
  fleet_all_int_all_default_space_only: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
      },
      spaces: ['default'],
    },
    username: 'fleet_all_int_all_default_space_only',
    password: 'changeme',
  },
  fleet_read_only: {
    permissions: {
      feature: {
        fleetv2: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_read_only',
    password: 'changeme',
  },
  fleet_minimal_all_only: {
    permissions: {
      feature: {
        fleetv2: ['minimal_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_minimal_all_only',
    password: 'changeme',
  },
  fleet_minimal_read_only: {
    permissions: {
      feature: {
        fleetv2: ['minimal_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_minimal_read_only',
    password: 'changeme',
  },
  fleet_agents_read_only: {
    permissions: {
      feature: {
        fleetv2: ['agents_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agents_read_only',
    password: 'changeme',
  },
  fleet_agents_all_only: {
    permissions: {
      feature: {
        fleetv2: ['agents_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agents_all_only',
    password: 'changeme',
  },
  fleet_settings_read_only: {
    permissions: {
      feature: {
        fleetv2: ['settings_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_settings_read_only',
    password: 'changeme',
  },
  fleet_settings_all_only: {
    permissions: {
      feature: {
        fleetv2: ['settings_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_settings_all_only',
    password: 'changeme',
  },
  fleet_agent_policies_read_only: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_read_only',
    password: 'changeme',
  },
  fleet_agent_policies_read_int_read: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_read'],
        fleet: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_read_int_read',
    password: 'changeme',
  },
  fleet_agent_policies_all_only: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_all_only',
    password: 'changeme',
  },
  fleet_agent_policies_all_and_settings_all_only: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_all', 'settings_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_all_and_settings_all_only',
    password: 'changeme',
  },
  setup: {
    permissions: {
      feature: {
        fleetv2: ['all', 'setup'],
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    username: 'setup',
    password: 'changeme',
  },
  fleet_no_access: {
    permissions: {
      feature: {
        dashboards: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_no_access',
    password: 'changeme',
  },
  fleet_all_only: {
    permissions: {
      feature: {
        fleetv2: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_only',
    password: 'changeme',
  },
  fleet_all_int_read: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_read',
    password: 'changeme',
  },
  integr_all_only: {
    permissions: {
      feature: {
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    username: 'integr_all',
    password: 'changeme',
  },
  fleet_all_int_all_siem_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV2: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_siem_all',
    password: 'changeme',
  },
  // Security write access through sub-feature-aware `minimal_all` (no sub-feature privileges).
  fleet_all_int_all_siem_minimal_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV2: ['minimal_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_siem_minimal_all',
    password: 'changeme',
  },
  // Security write access through the deprecated legacy `siem` feature.
  fleet_all_int_all_siem_legacy_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siem: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_siem_legacy_all',
    password: 'changeme',
  },
  // Read-only Security access: must not be allowed to upload security rules.
  fleet_all_int_all_siem_read: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV2: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_siem_read',
    password: 'changeme',
  },
  fleet_all_int_all_assistant_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        securitySolutionAssistant: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_assistant_all',
    password: 'changeme',
  },
  fleet_all_int_all_siem_all_ml_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV2: ['all'],
        ml: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_siem_all_ml_all',
    password: 'changeme',
  },
  // Has SIEM only in the default Space — used to verify that uploading into a Space
  // where the caller lacks the gated-asset privilege is rejected even when the same user holds
  // the privilege in the primary (default) Space.
  fleet_all_int_all_siem_default_only: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV2: ['all'],
      },
      spaces: ['default'],
    },
    username: 'fleet_all_int_all_siem_default_only',
    password: 'changeme',
  },
  // Can write dashboards, but has no Elasticsearch privileges.
  fleet_all_int_all_dashboard_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        dashboard: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_dashboard_all',
    password: 'changeme',
  },
  // Can manage ILM policies, but has no saved-object privileges beyond Fleet.
  fleet_all_int_all_manage_ilm: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    elasticsearch: { cluster: ['manage_ilm'] },
    username: 'fleet_all_int_all_manage_ilm',
    password: 'changeme',
  },
};

const DEFAULT_SPACE_ONLY_ROLES = new Set([
  'fleet_all_int_all_default_space_only',
  'fleet_all_int_all_siem_default_only',
]);

export const setupTestUsers = async (security: SecurityService, spaceAwarenessEnabled = false) => {
  for (const roleName in testUsers) {
    // fleetv2 privileges can only be restricted to specific spaces when space awareness is on.
    if (!spaceAwarenessEnabled && DEFAULT_SPACE_ONLY_ROLES.has(roleName)) {
      continue;
    }
    if (Object.hasOwn(testUsers, roleName)) {
      const user = testUsers[roleName];

      if (user.permissions) {
        await security.role.create(roleName, {
          kibana: [user.permissions],
          ...(user.elasticsearch ? { elasticsearch: user.elasticsearch } : {}),
        });
      }

      await security.user.create(user.username, {
        password: user.password,
        roles: [roleName],
        full_name: user.username,
      });
    }
  }
};
