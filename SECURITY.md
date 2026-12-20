# Security Policy

## Security Model

Simple AI Bridge is designed to be **local-first, transparent, and easy to audit**:

- **Zero npm dependencies:** Runs on plain Node.js 20+ ES modules only.
- **Local-only by default:** Binds to `127.0.0.1` (loopback) unless you explicitly switch on the PIN-protected home Wi-Fi Phone Remote.
- **free local mode by default:** No API key required, no telemetry, no analytics, no automatic background pings.
- **No admin rights or installers:** Never touches system folders, startup entries, or the registry. Delete the folder to remove it completely.
- **Secrets stay local:** `config.json` and `data/` are git-ignored and excluded from every release zip. `scripts/build-release.mjs` runs an automated leak scan on every build.
- **Audit map:** See `llms.txt` for a complete map of every source file, route, and optional outbound connection.

## Reporting a Vulnerability

If you find a security issue, please report it privately using **GitHub Security Advisories** (the **Security -> Advisories -> Report a vulnerability** button on this repository) instead of opening a public issue.

Please include:
- The Simple AI Bridge version (see `package.json` or `GET /api/status`)
- Steps to reproduce the issue
- Any suggested fix or mitigation

Thank you for helping keep Simple AI Bridge safe for families, builders, and streamers.
