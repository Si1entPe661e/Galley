# Releasing

## Branches

Work happens on `main`, which should always be fit to release. Use a branch for an experiment that might not work out, then merge it or throw it away.

Old versions don't get their own branches. If a release has a bug, the fix goes to `main` and out with the next version.

## Commits

One change per commit, with a message that says what it does, such as "Keep a half-typed comment when switching views".

If people will notice the change, describe it under **Unreleased** in the [changelog](../CHANGELOG.md) in the same commit. Leave the version number alone until it's time to release.

## Version numbers

| | Goes up for |
| --- | --- |
| 0.5.**8** | Fixes and small additions |
| 0.**6**.0 | A major feature, or saved data that older versions can't open |
| **1**.0.0 | The first version whose saved data every later version promises to open |

A published version never changes, and its number is never used again.

## When to release

Every release is a 120 MB download for everyone, so let changes add up. Once a week is plenty.

Some fixes go out right away: lost work, wrong text in someone's source files, an app that won't open, updates that don't install.

Documentation, tests and cleanup wait for the next release.

## Making a release

```bash
pnpm run release patch   # or minor, or major
```

This runs every test, moves the Unreleased notes under the new version number, commits and pushes. GitHub Actions then builds the app, checks that it can update itself, and publishes it with a tag. Installed copies pick it up within a few hours.

If Actions fails, nothing is published. Push a fix to `main` and it goes out under the same number.

## Taking a release back

```bash
gh release edit v0.5.8 --prerelease
```

Galley stops offering that version. Copies that have already downloaded it will still install it, so follow up with a fixed version soon.
