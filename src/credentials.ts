type Link = { href: string; name?: string };
export type Method = {
  id: string;
  type: string;
  displayName?: string;
  passkeyType?: string;
  createdDateTime?: string;
  _links?: { delete?: Link };
};

function normalizeEncodedCredentialId(value: string): string {
  const match = value.match(/^(.*)(\d)$/);
  if (!match) return value;
  const [, base, padCountText] = match;
  const padCount = Number(padCountText);
  const expectedPadCount = (4 - (base.length % 4)) % 4;
  return padCount === expectedPadCount ? base : value;
}
type Collection = { _embedded: { methods: Method[] }; _links: { enroll?: Link[] } };
type EncodedOptions = Omit<PublicKeyCredentialCreationOptions, 'challenge' | 'user' | 'excludeCredentials'> & {
  challenge: string;
  user: Omit<PublicKeyCredentialUserEntity, 'id'> & { id: string };
  excludeCredentials?: (Omit<PublicKeyCredentialDescriptor, 'id'> & { id: string })[];
};
type Registration = {
  type: string;
  state: string;
  publicKey: EncodedOptions;
  continuationToken: string;
  _links: { activate: Link };
};

export function decodeBase64Url(value: string): ArrayBuffer {
  const encoded = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = encoded.padEnd(encoded.length + ((4 - (encoded.length % 4)) % 4), '=');
  const bytes = Uint8Array.from(atob(padded), character => character.charCodeAt(0));
  return bytes.buffer;
}

export function encodeBase64Url(value: ArrayBuffer): string {
  return btoa(Array.from(new Uint8Array(value), byte => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function localApiPath(href: string, origin: string, tenantId: string): string {
  const url = new URL(href, origin);
  const prefix = `/${tenantId}/api/v1.0/me/methods`;
  if (url.origin !== origin || (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`))) {
    throw new Error('The API returned a link outside the configured credential endpoint.');
  }
  return `/credential-api${url.pathname}${url.search}`;
}

export function creationOptions(options: EncodedOptions, customRpId?: string): PublicKeyCredentialCreationOptions {
  if (!options?.challenge || !options.user?.id || !options.rp?.id) {
    throw new Error('Registration options are missing required WebAuthn fields.');
  }
  const resolvedTimeout = typeof options.timeout === 'number' && options.timeout > 0
    ? options.timeout
    : 120000;

  const resolvedExtensions = options.extensions && typeof options.extensions === 'object'
    ? { ...options.extensions, enforceCredentialProtectionPolicy: false }
    : options.extensions;

  const authenticatorSelection = options.authenticatorSelection && typeof options.authenticatorSelection === 'object'
    ? { ...options.authenticatorSelection }
    : options.authenticatorSelection;

  if (authenticatorSelection && 'authenticatorAttachment' in authenticatorSelection) {
    delete (authenticatorSelection as Record<string, unknown>).authenticatorAttachment;
  }

  return {
    ...options,
    timeout: resolvedTimeout,
    extensions: resolvedExtensions,
    authenticatorSelection,
    rp: { ...options.rp, id: customRpId || options.rp.id },
    challenge: decodeBase64Url(options.challenge),
    user: { ...options.user, id: decodeBase64Url(options.user.id) },
    excludeCredentials: options.excludeCredentials?.map(item => ({
      ...item,
      id: decodeBase64Url(normalizeEncodedCredentialId(item.id)),
    })),
  };
}

export class CredentialApi {
  constructor(private readonly origin: string, private readonly tenantId: string, private readonly token: string) {}

  private async request(href: string, method: string, body?: object): Promise<Response> {
    const response = await fetch(localApiPath(href, this.origin, this.tenantId), {
      method,
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      let details = '';
      const raw = await response.text();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          const apiError = parsed?.error;
          if (apiError?.message) {
            details = apiError.message;
            if (apiError.traceId || apiError.correlationId) {
              details += ` (traceId: ${apiError.traceId ?? 'n/a'}, correlationId: ${apiError.correlationId ?? 'n/a'})`;
            }
          } else if (typeof parsed?.message === 'string') {
            details = parsed.message;
          } else {
            details = raw.slice(0, 300);
          }
        } catch {
          details = raw.slice(0, 300);
        }
      }
      const reason = details
        ? ` ${details}`
        : response.status === 500
          ? ' The service returned no body. Retry with a fresh test user and confirm passkey profile + local account type.'
          : ' Check tenant API setup and permission resource.';
      throw new Error(`Credential management request failed (HTTP ${response.status}).${reason}`);
    }
    return response;
  }

  async list(): Promise<Collection> {
    const response = await this.request(`/${this.tenantId}/api/v1.0/me/methods`, 'GET');
    const collection: Collection = await response.json();
    if (!Array.isArray(collection?._embedded?.methods) || !collection._links) {
      throw new Error('The credential management API returned an unexpected list.');
    }
    return collection;
  }

  async register(collection: Collection, displayName: string, customRpId?: string): Promise<void> {
    const link = collection._links.enroll?.find(item => item.name === 'fido');
    if (!link?.href) throw new Error('Passkey enrollment is not available for this account.');
    const response = await this.request(link.href, 'POST');
    const registration: Registration = await response.json();
    if (registration.type !== 'fido' || registration.state !== 'interactionRequired' ||
        !registration.continuationToken || !registration._links?.activate?.href) {
      throw new Error('The credential management API returned an unexpected registration response.');
    }
    const publicKey = creationOptions(registration.publicKey, customRpId);
    const credential = await navigator.credentials.create({ publicKey });
    if (!(credential instanceof PublicKeyCredential) ||
        !(credential.response instanceof AuthenticatorAttestationResponse)) {
      throw new Error('The browser did not return a passkey registration response.');
    }
    const activated = await this.request(registration._links.activate.href, 'POST', {
      continuationToken: registration.continuationToken,
      displayName,
      publicKeyCredential: {
        id: encodeBase64Url(credential.rawId),
        attestationObject: encodeBase64Url(credential.response.attestationObject),
        clientDataJSON: encodeBase64Url(credential.response.clientDataJSON),
      },
    });
    const result: Method = await activated.json();
    if (result.type !== 'fido' || !result.id) {
      throw new Error('The API did not confirm the registered passkey. Refresh the list before trying again.');
    }
  }

  async delete(href: string): Promise<void> {
    await this.request(href, 'DELETE');
  }
}
