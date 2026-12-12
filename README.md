# ZafariFlow — ZafariTech

Internal order and project management workspace.

## Requirements
- Node.js 20+
- npm

## Setup
```bash
npm install
cp .env.example .env
```
Generate a session secret:
```bash
openssl rand -hex 32
```
Paste the result into `.env` as `SESSION_SECRET`.

Create the first administrator:
```bash
npm run admin:create
```
Run locally:
```bash
npm run dev
```
Open http://localhost:3000.

## Included
- Express API, SQLite database and SQLite-backed sessions
- Admin and developer role separation
- Assignment-scoped developer order access
- CSRF protection, Helmet security headers and login rate limiting
- Order archive/restore endpoints (archive preserves records)
- Personal profiles, profile image upload and password changes
- Responsive frontend, interactive developer dashboard and status distribution visualisation

## Important deployment notes
- Keep `.env`, `data/*.sqlite`, and uploaded profile images out of Git.
- Use HTTPS in production and set `NODE_ENV=production`.
- Back up the SQLite database and profile uploads regularly.
- Review the deployment environment, reverse proxy and backup/restore process before using live customer data.
- This release is a test-ready implementation; complete staging tests and security review before production deployment.

## Pre-GitHub test plan
1. Run `npm run check`.
2. Run `npm run admin:create` only if you do not already have an administrator.
3. Run `npm run dev`.
4. Test admin login, order creation, assignment, reassignment, archive and restore.
5. Test developer login, own-project-only visibility, updates, review submission and profile editing.
6. Verify that a developer cannot access `/api/admin/*` and cannot open another developer's order ID.
7. Restart the server and verify the login session persists until expiry.
8. Confirm profile photo URLs require an authenticated session.
9. Verify the active order list excludes archived records and the archive can restore them.

## GitHub
```bash
git status
git add .
git commit -m "Build ZafariFlow operations platform"
git push
```


## Agent portal (new)
- Agent accounts are created by administrators only.
- Agents can submit and view only their own referrals.
- Administrators can view, qualify, reject, and convert referrals into orders.
- Commissions are calculated from the referral's commission-rate snapshot when an administrator marks the linked order fully paid.
- Agents can view earned and paid commissions; only administrators can mark an earned commission as paid.
- Existing users and orders are preserved by the automatic SQLite users-table migration that adds the `agent` role.
- Agent temporary passwords must be at least 12 characters. Agents should change their password after first sign-in.

### Agent portal test checklist
1. Sign in as admin and create an agent with a commission rate.
2. Sign in as that agent and submit a referral.
3. Confirm another agent cannot retrieve that referral using API IDs or query parameters.
4. As admin, qualify and convert the referral into an order.
5. Mark the order payment status as `paid`; confirm an earned commission is created.
6. Mark the commission as paid; confirm the agent sees it in Paid commissions.
7. Deactivate the agent and confirm the session is rejected on the next authenticated request.
