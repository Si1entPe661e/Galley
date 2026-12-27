# Releasing

## Branches

Work happens on `main`, which should always be fit to release. Use a branch for an experiment that might not work out, then merge it or throw it away.

Old versions don't get their own branches. If a release has a bug, the fix goes to `main` and out with the next version.

## Commits

One change per commit. Messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
fix(comments): keep a half-typed comment when switching views

Why it was needed, and anything the diff doesn't show.
```

| Type | For |
| --- | --- |
| `feat` | Something people can do now that they couldn't before |
| `fix` | A bug |
| `perf` | The same thing, faster |
| `refactor` | Code that changes without changing what the app does |
| `style` | Code formatting. A change to how the app looks is a `feat` or a `fix` |
| `docs` | The README, the guide, pictures |
| `test` | Tests |
| `build`, `ci` | Packaging and dependencies, GitHub Actions |
| `chore` | Everything else. `chore(release)` is written by the release script |
| `revert` | Taking a commit back. Name its hash in the body |

The scope is optional: one lowercase word for the part of the app, such as `comments`, `versions`, `codex` or `tex`. The first line says what the commit does, like an instruction, in at most 100 characters and without a period.

If older versions can't open the data the new one saves, put `!` before the colon and explain it in a `BREAKING CHANGE:` line at the end of the body. [The .galley format](format.md) says how to avoid that, and what to do when you can't.

`pnpm install` turns on a Git hook that refuses other messages, and GitHub Actions checks them again on every push. Commits up to 0.6.2 are older than this rule and stay as they are.

If people will notice the change, describe it under **Unreleased** in the [changelog](../CHANGELOG.md) in the same commit. Leave the version number alone until it's time to release.

## Version numbers

| | Goes up for |
| --- | --- |
| 0.5.**8** | Fixes and small additions |
| 0.**6**.0 | A major feature, or saved data that older versions can't open |
| **1**.0.0 | The first version whose saved data every later version promises to open |

A `feat` doesn't raise the second number by itself; most are small additions. A breaking change always does, so `pnpm run release patch` refuses to run when there is one.

A published version never changes, and its number is never used again.

## When to release

Every release is a 120 MB download for everyone, so let changes add up. Once a week is plenty.

Some fixes go out right away: lost work, wrong text in someone's source files, an app that won't open, updates that don't install.

Documentation, tests and cleanup wait for the next release.

## Making a release

```bash
pnpm run release patch   # or minor, or major
```

This runs every test, moves the Unreleased notes under the new version number, commits it as `chore(release): 0.6.3` and pushes. GitHub Actions then builds the app, checks that it can update itself, and publishes it with a tag. Installed copies pick it up within a few hours.

Before a minor or major release it also runs `test/papers/run.mjs`, which edits a shelf of real arXiv papers in the app and checks what comes out. The papers stay on one Mac and aren't in the repository, so without them this step is skipped. It takes about half an hour. To run it at any other time:

```bash
node test/papers/run.mjs
```

If Actions fails, nothing is published. Push a fix to `main` and it goes out under the same number.

## Taking a release back

```bash
gh release edit v0.5.8 --prerelease
```

Galley stops offering that version. Copies that have already downloaded it will still install it, so follow up with a fixed version soon.
