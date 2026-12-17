# ZafariFlow — ZafariTech

ZafariFlow is an internal business operations and project management platform that helps ZafariTech manage orders, developers, agents, customer referrals, and commissions in one workspace.

## Key Features

- **Order Management:** Create, assign, reassign, track, archive, and restore orders.
- **Developer Management:** Manage developer accounts and track assigned orders.
- **Agent Management:** Create and manage agent accounts.
- **Referral Management:** Submit, review, qualify, reject, and convert customer referrals into orders.
- **Referral Activity Timeline:** Track referral progress and activity history.
- **Commission Tracking:** Track fixed commissions earned when referred customers fully pay for their orders.
- **Dashboards and Statistics:** Monitor order progress and status distribution.
- **User Profiles:** Manage personal information, profile pictures, and passwords.

## Technology Stack

- Node.js
- Express.js
- SQLite
- HTML
- CSS
- JavaScript

## Requirements

- Node.js 20+
- npm

## Getting Started

Clone the repository:

```bash
git clone https://github.com/tmachingur-code/zafariflow.git
cd zafariflow
```

Install dependencies:

```bash
npm install
```

Set up environment variables:

```bash
cp .env.example .env
```

Generate a session secret:

```bash
openssl rand -hex 32
```

Add the generated value to `.env` as `SESSION_SECRET`.

Create the first administrator account:

```bash
npm run admin:create
```

Start the application:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Open the application at https://www.zafari.tech

---

**ZafariFlow — Simplifying operations, strengthening accountability, and keeping teams connected.**
