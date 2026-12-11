import { InteractionRequiredAuthError, PublicClientApplication } from '@azure/msal-browser';
import { CredentialApi, type Method } from './credentials';

const tenantId = import.meta.env.VITE_TENANT_ID as string;
const clientId = import.meta.env.VITE_CLIENT_ID as string;
const host = import.meta.env.VITE_AUTHORITY_HOST as string;
const customRpId = import.meta.env.VITE_CUSTOM_RP_ID as string | undefined;
const apiOrigin = `https://${host}`;
const authority = `${apiOrigin}/${tenantId}`;
const scope = 'api://6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9/Me.UserAuthenticationMethod.Passkey.ReadWrite';
const claims = JSON.stringify({ access_token: {
  acrs: { essential: true, values: ['urn:user:registersecurityinfo'] },
  amr: { essential: true, values: ['ngcmfa'] },
} });

function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing page element: ${id}`);
  return result as T;
}
const status = element<HTMLParagraphElement>('status');
const signIn = element<HTMLButtonElement>('sign-in');
const signOut = element<HTMLButtonElement>('sign-out');
const management = element<HTMLElement>('management');
const refreshButton = element<HTMLButtonElement>('refresh');
const list = element<HTMLUListElement>('passkeys');
const nameInput = element<HTMLInputElement>('name');
const form = element<HTMLFormElement>('register');

const msal = new PublicClientApplication({
  auth: { clientId, authority, knownAuthorities: [host], redirectUri: window.location.origin },
  cache: { cacheLocation: 'sessionStorage', claimsBasedCachingEnabled: true },
});

async function token(): Promise<string> {
  const account = msal.getActiveAccount();
  if (!account) throw new Error('Sign in before managing passkeys.');
  const request = { account, scopes: [scope], claims };
  try {
    return (await msal.acquireTokenSilent(request)).accessToken;
  } catch (error) {
    if (!(error instanceof InteractionRequiredAuthError)) throw error;
    return (await msal.acquireTokenPopup(request)).accessToken;
  }
}

async function api(): Promise<CredentialApi> {
  return new CredentialApi(apiOrigin, tenantId, await token());
}

function showError(error: unknown): void {
  status.textContent = error instanceof Error ? error.message : 'An unexpected error occurred.';
}

async function refresh(): Promise<void> {
  const methods = (await (await api()).list())._embedded.methods.filter(method => method.type === 'fido');
  list.replaceChildren();
  if (methods.length === 0) list.textContent = 'No passkeys registered.';
  for (const method of methods) renderMethod(method);
}

function renderMethod(method: Method): void {
  const item = document.createElement('li');
  const label = document.createElement('span');
  label.textContent = `${method.displayName || 'Unnamed passkey'} — ${method.passkeyType || 'Unknown type'} — ${method.createdDateTime || 'Date unavailable'} `;
  item.append(label);
  const href = method._links?.delete?.href;
  if (href) {
    const button = document.createElement('button');
    button.textContent = 'Delete';
    button.addEventListener('click', async () => {
      if (!window.confirm('Delete this passkey? You may need to sign in again.')) return;
      try {
        await (await api()).delete(href);
        status.textContent = 'Passkey deleted.';
        await refresh();
      } catch (error) { showError(error); }
    });
    item.append(button);
  }
  list.append(item);
}

function showSignedIn(signedIn: boolean): void {
  signIn.hidden = signedIn;
  signOut.hidden = !signedIn;
  management.hidden = !signedIn;
}

signIn.addEventListener('click', async () => {
  try {
    const result = await msal.loginPopup({ scopes: ['openid', 'profile'] });
    msal.setActiveAccount(result.account);
    showSignedIn(true);
    status.textContent = 'Signed in. Select Load or refresh passkeys to manage credentials.';
  } catch (error) { showError(error); }
});
signOut.addEventListener('click', async () => {
  try { await msal.logoutPopup({ account: msal.getActiveAccount() }); showSignedIn(false); }
  catch (error) { showError(error); }
});
refreshButton.addEventListener('click', async () => {
  try { await refresh(); status.textContent = 'Passkeys loaded.'; }
  catch (error) { showError(error); }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const client = await api();
    await client.register(await client.list(), nameInput.value.trim(), customRpId);
    nameInput.value = '';
    status.textContent = 'Passkey registered.';
    await refresh();
  } catch (error) { showError(error); }
});

async function start(): Promise<void> {
  if (!tenantId || !clientId || !host) throw new Error('Configure the tenant, client and authority host in .env.');
  await msal.initialize();
  const account = msal.getAllAccounts()[0];
  if (account) {
    msal.setActiveAccount(account);
    showSignedIn(true);
    status.textContent = 'Select Load or refresh passkeys to manage credentials.';
  }
}
start().catch(showError);
