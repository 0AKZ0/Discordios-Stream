# Security Policy

## Reporting a vulnerability

Do not publish exploit details, credentials, personal data, or unpatched vulnerabilities in public issues. Use GitHub's private vulnerability reporting feature (**Security → Report a vulnerability**) when available.

Include the affected version, impact, and reproducible steps. Remove real user data, tokens, passwords, and other secrets from reports.

## Secrets and sensitive files

- Keep production credentials in the hosting provider's environment-variable settings.
- Never commit `.env`, populated `.env.*` files, private keys, certificates, backups, room data, or visit data.
- Keep `.env.example` limited to empty values and non-secret placeholders.
- Treat all browser-side code and configuration as public.
- The GIPHY integration uses the server-side `GIPHY_API_KEY` variable. Never place this key in `public/` or expose it through an API response.
- If a credential was committed or exposed, revoke or rotate it immediately. Removing it from the current files does not remove it from Git history. The former GIPHY key embedded in `public/app.js` must be revoked and replaced.

Do not paste secrets into issues, pull requests, screenshots, logs, or support messages.

## Before deployment

1. Inspect the deployment archive and confirm that it contains no secrets, private keys, certificates, or backups.
2. Configure production values only in the hosting provider's environment settings.
3. Run `npm ci`, `npm test`, and `npm audit --audit-level=high`.
4. Review GitHub Actions results and Dependabot alerts.
5. Confirm that the GIPHY proxy does not expose its API key and that WebSocket connections from untrusted origins are rejected.

## User privacy

WebRTC may establish direct peer-to-peer connections. In that mode, participants may be able to discover network addresses, including IP addresses, of other peers.

A TURN server does not automatically guarantee privacy: relay mode must be configured and verified. Do not describe a connection as IP-private unless the application is confirmed to be using TURN relay as intended.
