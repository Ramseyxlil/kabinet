# Security policy

Kabinet holds health information about families. Please report security problems privately.

## Reporting a vulnerability

Email **abdulrafiu@izusoft.tech** with:

- what you found and where (URL, endpoint, file),
- the steps to reproduce it,
- what an attacker could do with it.

Please do not open a public issue, do not access or change other people's data beyond what is needed to show the problem, and do not run denial of service or spam tests against the live service.

We will reply within 3 working days, keep you updated, and credit you when the fix ships if you want.

## Also report privately

- A way to get a **green verdict for a pack that should not be green** (an unknown, unread, expired or recalled pack). We treat this as a security problem.
- Any way health data reaches logs, analytics, emails or another household.
- Prompt injection that changes a verdict, an alert or an agent's action.

## Supported versions

The latest release of the Android app and the current `main` branch of the backend.

## Scope

In scope: this repository, the Android app and the Kabinet API and website. Out of scope: third-party services (Azure, Google Play, Firebase) themselves; report those to their vendors.
