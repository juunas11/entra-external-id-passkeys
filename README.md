# External ID passkey demo

An instructional TypeScript SPA for Microsoft-hosted sign-in and the External ID credential management API. The application handles passkey registration, listing and deletion; Entra handles the sign-in ceremony. This is a development demo, not a production-ready deployment.

**Status:** The build and local unit tests can run without a tenant. The end-to-end tenant flows and authenticator combinations have not yet been verified.

## Prerequisites

- Node.js 20.17 or newer.
- A non-production Microsoft Entra external tenant; an administrator with permissions to configure its app, policies, and API access.
- An email-and-password or username-and-password local account, with a working MFA method. Microsoft requires MFA within five minutes of passkey registration.
- A WebAuthn-capable browser and an authenticator.
- An HTTPS app origin whose hostname is the relying-party hostname or a subdomain of it. The app and its certificate must be reachable and trusted by the browser.

## Tenant setup

1. Register a single-tenant SPA and configure its exact HTTPS origin as the SPA redirect URI, such as `https://auth.login.example.com:3000`. Add it to a sign-up/sign-in user flow.
2. Enable **Passkey (FIDO2)**, enable self-service setup and configure a passkey profile targeting the test user. Configure MFA and a fallback method before testing.
3. [Provision the credential management API service principal](https://learn.microsoft.com/en-us/entra/identity-platform/reference-credential-management-api#configure-credential-management-api-access), add its delegated `Me.UserAuthenticationMethod.Passkey.ReadWrite` permission to the SPA, and grant consent as required. The API does not accept application-only tokens.
4. If using a custom URL domain, complete its Entra configuration first. Follow the [custom-domain instructions](https://learn.microsoft.com/en-us/entra/identity-platform/reference-credential-management-api#use-a-custom-url-domain): use it as the authentication/API hostname and registration RP ID, and host the app at that hostname or a subdomain.

Microsoft's sample also describes a local development setup using a subdomain of the tenant's default `ciamlogin.com` hostname. Such a hostname is for local testing, not a domain you own or control for deployment. See the [official sample](https://github.com/Azure-Samples/ms-identity-ciam-native-javascript-samples/tree/main/passkey-sample) for its Windows hosts-file and certificate steps. Do not edit hosts files or trust certificates on shared machines without authorization.

## Local setup

1. Copy `.env.example` to `.env`. Set the tenant GUID, application client ID, Entra hostname, app hostname, and paths to the certificate and private key. Set `VITE_CUSTOM_RP_ID` to your Entra custom URL domain hostname only when using a custom URL domain; otherwise leave it empty.
2. Arrange DNS or an authorized local hosts-file mapping so `VITE_APP_HOST` resolves to the local machine. Use an HTTPS certificate valid and trusted for this hostname. Never commit the private key, certificate or local settings.
   - You can generate local PEM files with:

   ```powershell
   Set-Location C:\Dev\external-id-passkeys
   .\scripts\create-dev-cert.ps1 -HostName auth.customerlogin-test.joonasw.net -TrustCertificate
   ```

   This creates `local-cert.pem` and `local-key.pem` in the project root. With `-TrustCertificate`, it also attempts to trust the certificate for the current user and prints a manual-import hint if your environment blocks automatic trust.
3. Run:

   ```powershell
   npm install
   npm run dev
   ```

4. Open the configured `https://<app-host>:3000`, sign in, and select **Load or refresh passkeys**. Complete interactive verification if prompted. Register a passkey, then refresh, sign out and use Microsoft-hosted sign-in to test it. To test passkey MFA separately, configure the required Conditional Access policy, use password sign-in, and choose the passkey at the MFA step.

`npm run build` checks types and produces a static bundle; `npm test` runs focused local tests. The bundle requires a separately designed and secured API routing solution: the development server's `/credential-api` proxy only exists while `npm run dev` is running and must not be used as a production gateway.

## Architecture and safety

The SPA obtains a delegated access token using MSAL. It lists methods and follows the service's enrollment and activation links, using `navigator.credentials.create` between those requests. Returned links are restricted to the configured Entra origin and tenant before the development proxy forwards them. The SPA neither receives nor stores a passkey private key. Entra performs the subsequent sign-in, not this SPA.

The local Vite proxy forwards the credential API route to the configured Entra host to avoid browser cross-origin restrictions. It is intended only for a trusted local development environment; production requires a separately reviewed, restricted deployment architecture. No tokens or continuation tokens should be logged.

Deletion is immediate, and deleting the credential used for the current session can end that session. Maintain a separate MFA method and a recovery path before testing. Test registration cancellation, authentication errors and device loss in a disposable test account. Do not use this sample to access production accounts.

## Verification still needed

Validate the full list/register/delete flow, MFA freshness and interactive token acquisition against a real test tenant. Test Windows Hello, a hardware key, a synced provider, and cross-device QR flows on available devices. Record unavailable cases as untested. The exact browser ceremony and platform options may depend on the tenant policy and service response.

## Troubleshooting setup mismatches

- **Cannot find the permission in Microsoft Graph:** the passkey scope is on the **Credential Management API** resource (`appId` `6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9`), not on Graph. If needed, create the service principal first with Graph Explorer:

  ```http
  POST https://graph.microsoft.com/v1.0/servicePrincipals
  Content-Type: application/json

  {"appId":"6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9"}
  ```

- **No MFA registration prompt for the test user:** create a Conditional Access policy requiring MFA for this application and user, and enable at least one supported MFA method in the external tenant. Reference: [Add MFA to customer app](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-multifactor-authentication-customers).

- **`localhost` fails passkey registration with custom RP ID:** if `VITE_CUSTOM_RP_ID=login.example.com`, `VITE_APP_HOST` must be that host or a subdomain, for example `auth.login.example.com`.

- **Browser keeps offering synced providers (1Password/Microsoft Password Manager) instead of Windows Hello:** in the passkey chooser select the device option (for example **Use this device** / **Windows Hello** / **USB security key**), not the password-manager option. If the browser auto-selects a synced provider, temporarily disable that provider's passkey autofill/integration or use a profile/browser where only Windows Hello is available, then retry registration.
