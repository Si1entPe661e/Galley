<p align="center">
  <img src="docs/images/icon.png" width="128" alt="Galley icon">
</p>

<h1 align="center">Galley</h1>

<p align="center">Mark up the PDF. Codex fixes the TeX.</p>

<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><b>Download for Mac</b></a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-dark.webp">
  <img src="docs/images/demo-light.webp" width="100%" alt="Highlighting two sentences in a paper, commenting on them, submitting both, and choosing between three rewrites">
</picture>
</p>

You notice problems in the PDF, but you have to fix them in the TeX. So you find the sentence on page 7, find it again somewhere in `results.tex`, fix it, recompile, and lose your place.

In Galley you write on the page. Highlight a sentence, type "too hedgy", keep reading. When you get to the end, submit the whole pile at once. Codex edits the source, the paper recompiles, and every change comes back boxed on the page you marked up, right where you left the comment.

## Be as blunt as you like

These are comments from the paper in the animation, with what Codex actually did.

| Comment | Result |
| --- | --- |
| Cut the throat-clearing | <del>It is very important to note that the</del> The effect is concentrated among homes that were quiet before the opening<del>, and that it is not present</del> and is absent for homes that were already noisy. |
| Say this in half the words | Three shorter sentences to choose from. Pick one, or reroll with a hint. |
| Does 0.61 square with Table 1? | No edit, only an answer: "A decline of 0.61 percent per decibel would imply an average exposure increase of about 6.9 decibels. The manuscript does not report that increase." |

## The page holds still

Rewrite one sentence and a normal PDF reflows until nothing is where you remember it. Galley sets the new words into the old layout instead, with deletions struck through and additions in blue. Page 7 is still page 7.

Press <kbd>⌘4</kbd> when you want to see the paper as it will really print.

## Keep every draft

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/compare-dark.webp">
  <img src="docs/images/compare-light.webp" width="100%" alt="Two versions of the same paper compared on one page, with solid boxes for one version and dashed boxes for the other">
</picture>
</p>

Each batch of comments makes a new version and leaves the old ones alone. You can go back to any of them and try something else from there.

Select a few versions to compare them on the page. Solid boxes are one version's changes, dashed boxes are another's. If you like parts of both, merge them. Codex does the merging, and where two versions contradict each other it asks you which one is right.

## Install

1. Download the `.dmg` from the [latest release](https://github.com/Si1entPe661e/Galley/releases/latest) and drag Galley to Applications.
2. Open it. macOS will refuse the first time, because the app isn't notarized. Go to System Settings → Privacy & Security and click Open Anyway.

You need a Mac with Apple silicon and macOS 13 or later, the [Codex CLI](https://developers.openai.com/codex/cli) with an account, and MacTeX or TeX Live. From then on Galley updates itself.

## Questions

**Will it mess with my files?**<br>
Comments never change your PDF or your `.tex` files. The edited copies are kept next to the paper in a hidden `.galley` folder, or in a folder you pick in Settings, until you choose Update Source Files. The chat window (<kbd>⌘J</kbd>) is the exception: that's a full Codex session in your project folder, so it edits files directly, with whatever permissions your Codex config gives it.

**What if I only have the PDF?**<br>
You can still comment and get rewrites, drawn over the original text. There's no source to recompile, so you won't get a new typeset PDF.

**Does it work with Overleaf?**<br>
There's no sync. Download or clone the project and open the folder.

**What does it cost?**<br>
Galley uses your own Codex login, so edits count toward your plan's limits.

**Does it speak Chinese?**<br>
Yes. Papers can be in Chinese, and you can switch the interface in Settings → General.

**Why "Galley"?**<br>
Galley proofs were the long trial sheets a printer sent back for the author to scribble on.

## Build it yourself

With Node 24 and pnpm:

```bash
pnpm install
pnpm start
```

`pnpm test` runs the tests in the background without opening a window, and `pnpm run package` makes the `.dmg`. There's more about the code and releases in the [guide](docs/guide.md#development).
