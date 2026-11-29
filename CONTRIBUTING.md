# Contributing to Kabinet

Thank you for helping. Kabinet tells families whether a medicine pack looks safe to use, so we care about two things above all: never showing a false green, and keeping people's health data private.

## Ground rules

1. **Never a false green.** Green only when every check passed on data the user confirmed. Anything unknown, unread or unconfirmed is amber. A pull request that could turn an unknown into a green will not be merged.
2. **Verdicts come from code and rules files only.** The model reads photos, finds leaflet passages and words sentences. It never decides safety, never diagnoses and never writes a dose. Doses appear only as exact quotes from the stored leaflet.
3. **Rules need the owner's approval.** New or changed rules in `api/src/rules/` ship switched off behind a flag. Say where each rule comes from (leaflet section, NAFDAC notice, national schedule).
4. **Health data stays out of logs, analytics, test fixtures and issues.** Use made-up people and the fixture packs.
5. **Amber never says "fake".** Only an approved NAFDAC alert can make a red for authenticity.

## Getting started

```bash
docker compose up --build      # the whole stack, no cloud account needed
```

See the README for the addresses. Without Docker you can still run the tests:

```bash
pnpm install
pnpm -r test
cd app && flutter test
```

Requirements for working without Docker: Node 24, pnpm 9, Flutter (version in `.github/workflows/android.yml`), JDK 17 and the Android SDK for the app. The devcontainer (`.devcontainer/`) has Node, pnpm and Docker ready.

## Making a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Branch from `main`. Keep pull requests small and focused.
3. Add or update tests. Anything touching verdicts, rules, extraction or health data needs a test that shows unknown data does not become green.
4. Run the tests locally. Pull requests run the fast tests; the emulator matrix and the safety suite run on release tags.
5. Fill in the pull request template. Label safety-related work `safety`; it needs a second review.

## Style

- TypeScript strict mode, no `any` without a comment saying why.
- Plain language in everything users see: short sentences, no jargon. Users read English, Pidgin, Yoruba, Hausa and Igbo.
- User-facing safety text (red and emergency cards) is fixed text in code, never generated, and reviewed before it ships in a new language.
- Commit messages: one line in the imperative, saying what changed.
- No em dashes in code, docs or user text.

## Licence

By contributing you agree that your contribution is licensed under the [AGPL-3.0](LICENSE).

## Questions

Use GitHub Discussions, or email abdulrafiu@izusoft.tech. For security problems, see [SECURITY.md](SECURITY.md).
