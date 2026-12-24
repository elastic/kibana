/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readTargetIdFromCertificate } from './target_id';

// Self-signed throwaway certificates, valid for a century, generated with openssl.
// SANs: kibana.local, EIDENT.shop-1.project.observability.type.acme.organization
const PROJECT_CERTIFICATE = `
-----BEGIN CERTIFICATE-----
MIIB0TCCAXagAwIBAgIUHxdk7dzyQ47tQ61+Jze3kwiphpMwCgYIKoZIzj0EAwIw
ETEPMA0GA1UEAwwGa2liYW5hMCAXDTI2MTIxNDE2MDMxNVoYDzIxMjYxMTIwMTYw
MzE1WjARMQ8wDQYDVQQDDAZraWJhbmEwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNC
AARW7CcVzYHW80lD15OuJJUlddT9XLrdKpio/GIyJjydPXYphEWY4ZOGXggjhHUb
zEgpLGfsg6GC0i+SIYrKmSHEo4GpMIGmMB0GA1UdDgQWBBSrjfpyiBW+flGBGdR6
guMZKUP6BTAfBgNVHSMEGDAWgBSrjfpyiBW+flGBGdR6guMZKUP6BTAPBgNVHRMB
Af8EBTADAQH/MFMGA1UdEQRMMEqCDGtpYmFuYS5sb2NhbII6RUlERU5ULnNob3At
MS5wcm9qZWN0Lm9ic2VydmFiaWxpdHkudHlwZS5hY21lLm9yZ2FuaXphdGlvbjAK
BggqhkjOPQQDAgNJADBGAiEAtDItIlZoZBHVNHlsfQTLD+PFDVjXF9kCXEwU0NJu
zw0CIQCierE9xURkLvRqUUDsaW8gZDT5WZDMW50L/gSAw5kTcw==
-----END CERTIFICATE-----
`;
// SANs: kibana.local
const PLAIN_CERTIFICATE = `
-----BEGIN CERTIFICATE-----
MIIBkzCCATigAwIBAgIUfiEbSjRf3P0yDqIqjyDgL1Ie2d0wCgYIKoZIzj0EAwIw
ETEPMA0GA1UEAwwGa2liYW5hMCAXDTI2MTIxNDE2MDMxNVoYDzIxMjYxMTIwMTYw
MzE1WjARMQ8wDQYDVQQDDAZraWJhbmEwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNC
AAQLFjn6MPnpas1TqJOkpH/oo1FhZ/Ipg5S4oSvD2N8foyHksqleEhfpaWy0NgCN
4KV0zdav/1A+Pk+uX1e6l0yRo2wwajAdBgNVHQ4EFgQU1ZZkh78c2nuWcgFeoSxH
IFl2EvUwHwYDVR0jBBgwFoAU1ZZkh78c2nuWcgFeoSxHIFl2EvUwDwYDVR0TAQH/
BAUwAwEB/zAXBgNVHREEEDAOggxraWJhbmEubG9jYWwwCgYIKoZIzj0EAwIDSQAw
RgIhAJjAXrUKdUQft8x0CdGN2LEDtYMEZ+mXmaUaj3vZg7sqAiEAx0VOgTlLPFiF
rjPgozQXtZGqljnp6UBT/gYioO7Sd5s=
-----END CERTIFICATE-----
`;

describe('readTargetIdFromCertificate', () => {
  it('reads the project id from the identity SAN, ignoring its case and other SANs', () => {
    expect(readTargetIdFromCertificate(PROJECT_CERTIFICATE)).toBe('shop-1');
  });

  it('returns undefined when no SAN names a project', () => {
    expect(readTargetIdFromCertificate(PLAIN_CERTIFICATE)).toBeUndefined();
  });
});
