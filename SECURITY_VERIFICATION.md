# Security and build verification

Changes include the Node typings manifest/lockfile mismatch, campaign stop authorization ordering, credentialed CORS trust, database-error redaction, consistent API errors, OAuth state cookie binding and fragment-based sign-in tickets. Static Vite builds have sensible defaults. Unsupported direct-message mention expansion was removed; text should not generate mass notifications.

## Configuration before deployment

- Rotate the previously exposed Clerk secret and keep the replacement in your hosting provider's secret store.
- Configure APP_ORIGIN to the exact public HTTPS frontend origin for production OAuth and Clerk proxying. Set CORS_ALLOWED_ORIGINS only for explicitly trusted additional origins.
- Ensure the Discord OAuth redirect URI matches APP_ORIGIN + /api/auth/discord/callback.
- Existing Clerk accounts that share an email with a Discord account but are not explicitly linked are blocked from implicit linking. Test account linking separately.
- OAuth state is process-local; multiple replicas require shared state storage for reliable callbacks.
- Use an isolated staging database. Do not run destructive schema synchronization on production.
- Existing Discord user-account automation is not validated or enhanced by these checks. Use an authorized bot for compliant, consent-based messaging.

## Verification

With Node 22.16 or 24 and pnpm 10:

- pnpm run test:security
- pnpm install --frozen-lockfile --prod=false
- pnpm run build

These tests use no database, credentials or network messaging. Some are source guards rather than end-to-end tests. A passing build does not prove the running application is configured or working. Authenticated browser integration tests require a configured staging environment.
