<p align="center">
<a href="https://github.com/Si1entPe661e/Galley/releases/latest"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.webp">
  <img src="docs/images/banner-light.webp" width="100%" alt="Galley. Mark up the PDF. Codex fixes the TeX.">
</picture></a>
</p>

<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><b>Download for Mac</b></a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/Si1entPe661e/Galley/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><img src="https://img.shields.io/github/v/release/Si1entPe661e/Galley?label=release&color=0b63c4" alt="Latest release"></a>
  <a href="#install"><img src="https://img.shields.io/badge/macOS%2013%2B-Apple%20silicon-555" alt="macOS 13 or later on Apple silicon"></a>
  <a href="https://developers.openai.com/codex/cli"><img src="https://img.shields.io/badge/runs%20on-Codex%20CLI-555" alt="Runs on the Codex CLI"></a>
</p>

You notice problems in the PDF, but you have to fix them in the TeX. So you find the sentence on page 7, find it again somewhere in `results.tex`, fix it, recompile, and lose your place.

Galley is a Mac app that lets you stay on the page. Highlight a sentence, type "too hedgy", keep reading. At the end, submit the whole pile. Codex edits the source, the paper recompiles, and every change comes back boxed on the page, right where you left the comment.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-dark.webp">
  <img src="docs/images/demo-light.webp" width="100%" alt="Highlighting two sentences in a paper, commenting on them, submitting both, and choosing between three rewrites">
</picture>
</p>

## Be as blunt as you like

Four comments on the paper above, and what Codex did with them.

| You write | You get |
| --- | --- |
| Cut the throat-clearing | <del>It is very important to note that the</del> The effect is concentrated among homes that were quiet before the opening<del>, and that it is not present</del> and is absent for homes that were already noisy. |
| Say this in half the words | Three rewrites to pick from. One of them: "Researchers have long studied noise exposure among the many people who live near airports." |
| Too hedgy | <del>We think that this assumption is maybe reasonable because the contour was drawn by</del> The engineering model used to draw the noise contour excluded housing data, lending support to the parallel-trends assumption. |
| Does 0.61 square with Table 1? | An answer, and no edit: "A decline of 0.61 percent per decibel would imply an average exposure increase of about 6.9 decibels. The manuscript does not report that increase." |

If something is missing rather than wrong, there's nothing to highlight. Leave a [sticky note](docs/guide.md#comments) where it should go, and Codex works out what to add from the lines around it.

## The page holds still

Rewrite one sentence and a normal PDF reflows until nothing is where you remember it. Galley sets the new words into the old layout instead, with deletions struck through and additions in blue. Page 7 is still page 7.

Press <kbd>⌘4</kbd> to see the paper as it will really print.

## Two drafts, one page

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/compare-dark.webp">
  <img src="docs/images/compare-light.webp" width="100%" alt="Two versions of the same paper compared on one page, with solid boxes for one version and dashed boxes for the other">
</picture>
</p>

Each batch of comments makes a new version and leaves the old ones alone, so you can go back to any of them and try something else from there. Or stay on a version while you work on it, and use its history to go back. Small edits in a row share one line in the list, and so do a merge and the versions that went into it. Click the line to see everything that changed, or open it to go through them one by one.

Pick two versions to see both on the same page. Solid boxes are one version's changes, dashed boxes are the other's. If you like parts of each, merge them. Codex does the merging, and asks you wherever the two contradict each other.

## Easy on the eyes at 2 a.m.

<p align="center">
  <img src="docs/images/themes.webp" width="100%" alt="The Galley window in four themes: Tokyo Night, Nord, Rosé Pine and Gruvbox">
</p>

Eight themes, each in light and dark. In the dark, the PDF goes dark too and its figures keep their colors. If white pages bother you in daylight, give them a cream, yellow or green tint. The file itself never changes.

## Install

1. Download the `.dmg` from the [latest release](https://github.com/Si1entPe661e/Galley/releases/latest) and drag Galley to Applications.
2. Open it. macOS will refuse the first time, because the app isn't notarized. Go to System Settings → Privacy & Security and click Open Anyway.
3. Open the folder that holds your paper.

You need a Mac with Apple silicon and macOS 13 or later, the [Codex CLI](https://developers.openai.com/codex/cli) with an account, and MacTeX or TeX Live. From then on Galley updates itself.

The [guide](docs/guide.md) covers the rest: [groups of comments](docs/guide.md#groups), [skills and files](docs/guide.md#skills-and-files), [chat](docs/guide.md#chat) and every [shortcut](docs/guide.md#shortcuts).

## Questions

<details>
<summary><b>Will it mess with my files?</b></summary><br>

Comments never change your PDF or your `.tex` files. The edited copies are kept next to the paper in a hidden `.galley` folder, or in a folder you pick in Settings, until you choose Update Source Files.

The chat window (<kbd>⌘J</kbd>) is the exception. That's a full Codex session in your project folder, so it edits files directly, with whatever permissions your Codex config gives it.
</details>

<details>
<summary><b>What if I only have the PDF?</b></summary><br>

You can still comment and get rewrites, drawn over the original text. There's no source to recompile, so you won't get a new typeset PDF.
</details>

<details>
<summary><b>Does it work with Overleaf?</b></summary><br>

There's no sync. Download or clone the project and open the folder.
</details>

<details>
<summary><b>What does it cost?</b></summary><br>

Galley uses your own Codex login, so edits count toward your plan's limits.
</details>

<details>
<summary><b>Does it speak Chinese?</b></summary><br>

Yes. Papers can be in Chinese, and the interface comes in Simplified and Traditional Chinese. Switch it in Settings → General.
</details>

<details>
<summary><b>Why "Galley"?</b></summary><br>

Galley proofs were the long trial sheets a printer sent back for the author to scribble on.
</details>

## Build it yourself

With Node 24 and pnpm:

```bash
pnpm install
pnpm start
```

`pnpm test` runs the tests in the background without opening a window, and `pnpm run package` makes the `.dmg`. There's more about the code and releases in the [guide](docs/guide.md#development).
