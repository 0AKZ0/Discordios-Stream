# Security

## Reporting a vulnerability

Please do not publish exploit details, credentials, personal data, or an unpatched vulnerability in a public issue. Use GitHub's private vulnerability reporting feature (Security tab → Report a vulnerability) when available. Include the affected version, impact, and reproducible steps without real user data.

## Secrets and configuration

- Keep production credentials in the hosting provider's environment-variable settings.
- Never commit `.env`, `.env.*`, private keys, certificates, backups, room data, or visit data.
- `.env.example` must contain placeholders only.
- Treat browser-side values as public. GIPHY access now goes through the server-side `GIPHY_API_KEY` variable; do not put that key in `public/`.
- If a credential was ever committed, revoke/rotate it immediately. Removing it from the current tree does not remove it from Git history. The GIPHY key that used to be embedded in `public/app.js` must be revoked in the GIPHY dashboard and replaced with a new `GIPHY_API_KEY` in the hosting environment.
- Do not paste secrets into issues, pull requests, screenshots, logs, or support messages.

## Before deploying

1. Review the files included in the deployment archive.
2. Configure `PUBLIC_URL`, Discord OAuth credentials, TURN credentials, and `GIPHY_API_KEY` only in the hosting dashboard.
3. Run `npm ci`, `npm test`, and `npm audit --audit-level=high`.
4. Review GitHub Actions results and Dependabot alerts.
5. Confirm that `/api/giphy` does not return credentials and that WebSocket connections from unrelated origins are rejected.

## User privacy

WebRTC peer-to-peer connections can reveal network addresses to other participants unless relay mode is enabled and working. Explain this clearly to users and do not describe ordinary P2P mode as IP-private.
