# ZafariFlow coordinated security and agent-management update

This package is prepared from the supplied ZafariFlow source archive. It is a review/staging update only. It has not been deployed to production.

## Included

- Agent edit, archive, restore and referral-code history API/UI.
- Manual referral-code assignment during agent creation and editing.
- Lowest eligible referral-code allocation.
- Permanent referral-code registry; active codes are unique. Retired codes are reusable only when the registry confirms no referral/commission history for that code.
- Referral records capture the code used at submission time.
- TOTP-based admin 2FA using Node's built-in crypto, encrypted secrets and hashed one-time backup codes.
- Account-created and successful-login email notifications with delivery tracking.
- Security audit events.
- Admin referral empty-state navigation to Agent Management.

## Important deployment prerequisites

1. Install the added email dependency in the project directory:

   ```bash
   npm install nodemailer@^6.10.1
   ```

   The build environment used to prepare this ZIP could not reach the npm registry, so `package.json` is updated but `package-lock.json` still needs to be refreshed by this command. Commit both files together after installation.

2. Configure these values in the VPS `.env` file (never commit the real values):

   ```env
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=zafaritech.com@gmail.com
   SMTP_PASS=YOUR_GOOGLE_APP_PASSWORD
   EMAIL_FROM=ZafariFlow <zafaritech.com@gmail.com>
   APP_BASE_URL=https://zafari.tech
   TOTP_ENCRYPTION_KEY=BASE64_32_BYTE_KEY
   ```

3. Generate the TOTP encryption key on a trusted terminal:

   ```bash
   openssl rand -base64 32
   ```

   Store it securely in `.env` and back it up in your organization’s secret store. Losing it makes existing authenticator secrets undecryptable.

4. The first admin login after deployment requires TOTP enrollment. This implementation currently displays a manual authenticator setup key rather than a QR code; enter the key in the authenticator app. Backup codes are displayed once after enrollment.

## Database migration notes

`src/db.js` adds the new tables and columns idempotently on application startup. It also rebuilds `agent_profiles` to remove its old table-level referral-code UNIQUE constraint; the new registry enforces uniqueness for active codes and permits safe reuse of retired, unused codes.

Before deployment, take a consistent backup of both `data/zafariflow.sqlite` and `data/sessions.sqlite`. Run `PRAGMA foreign_key_check;` after startup. Do not run this first on production without a tested backup and maintenance window.

Historical referrals are backfilled with the agent's currently recorded referral code. Earlier code changes cannot be reconstructed if the previous application did not store the code on each referral. For safety, the current recorded code is treated as the code used by those legacy referrals.

## Validation performed in this preparation environment

- JavaScript syntax checks for server, database, routes, utilities, services, security code and frontend.
- TOTP unit tests using Node's built-in test runner.

A full integration test against SQLite, the live SMTP provider and browser UI still needs to be run in the local project after dependencies are installed. Do not deploy until these checks pass.

## Suggested local test commands

```bash
npm install
npm test
npm run check
```

Then test using a disposable copy of the database, not the live production database.

## Critical review points before production

- Verify that all admin accounts have valid recovery access before enforcing 2FA.
- Keep the TOTP encryption key stable across deployments and backups.
- Confirm Gmail SMTP delivery to a test mailbox.
- Confirm a retired code with historical referrals is rejected and an unused retired code can be reused.
- Confirm agent archival leaves referrals, commissions, orders and audit history intact.
- Confirm an existing admin session without a completed 2FA flag is rejected and redirected to login.
