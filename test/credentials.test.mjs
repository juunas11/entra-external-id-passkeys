import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CredentialApi, creationOptions, decodeBase64Url, encodeBase64Url, localApiPath } from '../.test-build/credentials.js';

test('base64url binary data round trips, including non-ASCII bytes', () => {
  const bytes = Uint8Array.from([0, 251, 255, 128]).buffer;
  assert.equal(encodeBase64Url(bytes), 'APv_gA');
  assert.deepEqual(decodeBase64Url('APv_gA'), bytes);
});

test('returned links stay within the configured origin and tenant', () => {
  const origin = 'https://login.example.com';
  const path = '/tenant/api/v1.0/me/methods/fido/abc?x=1';
  assert.equal(localApiPath(path, origin, 'tenant'), `/credential-api${path}`);
  assert.throws(() => localApiPath('https://evil.example/tenant/api/v1.0/me/methods', origin, 'tenant'));
  assert.throws(() => localApiPath('/other/api/v1.0/me/methods', origin, 'tenant'));
});

test('registration decodes binary options and overrides only a configured RP ID', () => {
  const input = {
    challenge: 'AQI', user: { id: '_w', name: 'user', displayName: 'User' },
    rp: { id: 'default.example', name: 'Example' }, pubKeyCredParams: [],
    timeout: 0,
    extensions: { enforceCredentialProtectionPolicy: true, hmacCreateSecret: true },
    authenticatorSelection: { authenticatorAttachment: 'cross-platform', userVerification: 'required' },
    excludeCredentials: [{ id: 'AA2', type: 'public-key' }],
  };
  const result = creationOptions(input, 'login.example.com');
  assert.equal(result.rp.id, 'login.example.com');
  assert.equal(result.timeout, 120000);
  assert.equal(result.extensions.enforceCredentialProtectionPolicy, false);
  assert.equal(result.extensions.hmacCreateSecret, true);
  assert.equal(result.authenticatorSelection.authenticatorAttachment, undefined);
  assert.equal(result.authenticatorSelection.userVerification, 'required');
  assert.deepEqual([...new Uint8Array(result.challenge)], [1, 2]);
  assert.deepEqual([...new Uint8Array(result.user.id)], [255]);
  assert.deepEqual([...new Uint8Array(result.excludeCredentials[0].id)], [0]);
  assert.equal(creationOptions(input).rp.id, 'default.example');
  assert.throws(() => creationOptions({ ...input, challenge: '' }));
});

test('API follows enrollment only when offered and surfaces HTTP errors', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (...args) => {
    calls.push(args);
    return new Response('denied', { status: 403 });
  };
  try {
    const api = new CredentialApi('https://login.example.com', 'tenant', 'test-token');
    await assert.rejects(api.list(), /HTTP 403/);
    assert.equal(calls[0][0], '/credential-api/tenant/api/v1.0/me/methods');
    assert.equal(calls[0][1].headers.Authorization, 'Bearer test-token');
    await assert.rejects(api.register({ _embedded: { methods: [] }, _links: {} }, 'test'), /not available/);
    assert.equal(calls.length, 1);
    await assert.rejects(api.delete('https://evil.example/tenant/api/v1.0/me/methods/fido/x'), /outside/);
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('registration completes the browser ceremony before activating the returned link', async () => {
  const originalFetch = globalThis.fetch;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalPublicKeyCredential = globalThis.PublicKeyCredential;
  const originalAttestationResponse = globalThis.AuthenticatorAttestationResponse;
  const calls = [];
  class TestAttestationResponse {
    attestationObject = Uint8Array.from([251, 255]).buffer;
    clientDataJSON = Uint8Array.from([1, 2]).buffer;
  }
  class TestCredential {
    id = 'credential-id';
    rawId = Uint8Array.from([16, 17]).buffer;
    response = new TestAttestationResponse();
    getClientExtensionResults() { return {}; }
  }
  globalThis.PublicKeyCredential = TestCredential;
  globalThis.AuthenticatorAttestationResponse = TestAttestationResponse;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { credentials: { create: async ({ publicKey }) => {
      assert.deepEqual([...new Uint8Array(publicKey.challenge)], [1, 2]);
      assert.equal(publicKey.rp.id, 'login.example.com');
      return new TestCredential();
    } } },
  });
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) {
      return Response.json({
        type: 'fido',
        state: 'interactionRequired',
        continuationToken: 'opaque-token',
        publicKey: {
          challenge: 'AQI',
          user: { id: '_w', name: 'user', displayName: 'User' },
          rp: { id: 'default.example', name: 'Example' },
          pubKeyCredParams: [],
        },
        _links: { activate: { href: '/tenant/api/v1.0/me/methods/fido/registration/activate' } },
      }, { status: 202 });
    }
    return Response.json({ type: 'fido', id: 'credential-id' }, { status: 201 });
  };
  try {
    const api = new CredentialApi('https://login.example.com', 'tenant', 'test-token');
    await api.register({
      _embedded: { methods: [] },
      _links: { enroll: [{ name: 'fido', href: '/tenant/api/v1.0/me/methods/fido' }] },
    }, 'Laptop', 'login.example.com');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, '/credential-api/tenant/api/v1.0/me/methods/fido/registration/activate');
    assert.deepEqual(JSON.parse(calls[1].options.body), {
      continuationToken: 'opaque-token',
      displayName: 'Laptop',
      publicKeyCredential: {
        id: 'EBE',
        attestationObject: '-_8',
        clientDataJSON: 'AQI',
      },
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
    if (originalPublicKeyCredential) globalThis.PublicKeyCredential = originalPublicKeyCredential;
    else delete globalThis.PublicKeyCredential;
    if (originalAttestationResponse) globalThis.AuthenticatorAttestationResponse = originalAttestationResponse;
    else delete globalThis.AuthenticatorAttestationResponse;
  }
});
