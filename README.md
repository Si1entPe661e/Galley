<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><img src="docs/images/icon.png" width="88" alt=""></a>
</p>
<h1 align="center">Galley</h1>
<p align="center">Mark up your paper the way you would on a printout.<br>Get it back revised.</p>
<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><b>Download for Mac</b></a> &nbsp;·&nbsp;
  <a href="docs/guide.md">Guide</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">What’s new</a>
</p>

<p align="center">
<picture>
  <source type="image/avif" media="(prefers-color-scheme: dark)" srcset="docs/images/film-dark.avif">
  <source type="image/avif" srcset="docs/images/film-light.avif">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/film-dark.webp">
  <img src="docs/images/film-light.webp" width="100%" alt="Someone reads a paper, highlights two sentences and writes what bothers them. The paper comes back with both rewritten in place, and they pick a different wording for one of them.">
</picture>
</p>

You print the paper, take a pen and write in the margin: *too hedgy*. *Say this in half the words*. *Does this match the table?* That part goes quickly. Working it all into the TeX afterwards is what eats the evening.

In Galley you do the first part on screen, and Codex does the second. Read, mark what bothers you, submit the pile. The paper comes back revised and typeset, with every change marked on the page you were reading.

## Say it the way you’d say it

A few words are enough. These are real comments on the paper above, and what came back.

| You write | You get |
| --- | --- |
| Cut the throat-clearing | <del>It is very important to note that the</del> The effect is concentrated among homes that were quiet before the opening<del>, and that it is not present</del> and is absent for homes that were already noisy. |
| Say this in half the words | Three rewrites to pick from. One of them: “Researchers have long studied noise exposure among the many people who live near airports.” |
| Too hedgy | <del>We think that this assumption is maybe reasonable because the contour was drawn by</del> The engineering model used to draw the noise contour excluded housing data, lending support to the parallel-trends assumption. |
| Does 0.61 square with Table 1? | An answer, and no edit: “A decline of 0.61 percent per decibel would imply an average exposure increase of about 6.9 decibels. The manuscript does not report that increase.” |

If something is missing, there’s nothing to highlight. Stick a note where it should go and say what you want there.

## You never lose your place

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/changes-dark.webp">
  <img src="docs/images/changes-light.webp" width="100%" alt="A page of the paper with two sentences rewritten in place: old words struck through, new words in blue">
</picture>
</p>

A rewritten sentence sits where the old one was, so the page looks the way you remember it and page 7 is still page 7. You can read straight through and judge each change in its context. To see the paper as it will print, press <kbd>⌘4</kbd>.

## You get the last word

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/options-dark.webp">
  <img src="docs/images/options-light.webp" width="100%" alt="One sentence with its original and three rewrites side by side, the first one chosen">
</picture>
</p>

Ask for three wordings and click the one you’d have written. If none of them is, say why and roll again, or keep your own sentence. The page changes as you choose, and you can come back to it next week.

## Go back whenever you like

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/compare-dark.webp">
  <img src="docs/images/compare-light.webp" width="100%" alt="Two versions of the paper compared on one page: solid boxes for one, dashed boxes for the other, and a list of the differences">
</picture>
</p>

Every round is kept, so you can be bold with the introduction and still have the careful one. Take an old version in another direction, lay the two over each other on the same page, and merge the parts you like from both. For small fixes you can stay on the version you’re in. Its history still has every step.

None of this touches your own files. They change when you press <kbd>⌘S</kbd>, and not before.

## Read it in your own language

Set your native language and Galley translates papers written in another one: below each paragraph, in place of the text, or on a second page beside it. Equations and figures stay put, and so do your comments and the edits. Mark up the translation and Codex still fixes the original.

Don't need it? Don't set it, and it isn't there.

## Easy on the eyes at 2 a.m.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/themes-dark.webp">
  <img src="docs/images/themes-light.webp" width="100%" alt="The same window in four themes: Rosé Pine, Gruvbox, Nord and Tokyo Night">
</picture>
</p>

Pick one of eight themes. When it’s dark, the paper is dark too, and the figures keep their colors. If plain white is too much by day, give the pages a cream or green tint. The PDF you send out stays white.

## Bring your coauthor

Keep the paper in Dropbox or iCloud Drive and you can both work on it. Your comments and theirs end up on the same page, each with a small initial, so you can see who wanted what.

## Get started

1. Download the `.dmg` from the [latest release](https://github.com/Si1entPe661e/Galley/releases/latest) and drag Galley to Applications.
2. Open it. The first time, macOS refuses, because the app isn’t notarized. Go to System Settings → Privacy & Security and click Open Anyway.
3. Try the sample paper, or open the folder that holds yours.

You need a Mac with Apple silicon and macOS 13 or later, the [Codex CLI](https://developers.openai.com/codex/cli) with an account, and MacTeX or TeX Live. Edits run on your own Codex login and count toward your plan’s limits. Galley keeps itself up to date.

## Questions

<details>
<summary><b>Will it mess with my files?</b></summary><br>

No. Comments and edits are kept next to the paper in a hidden `.galley` folder, or in a folder you pick in Settings. Your PDF and `.tex` files don’t change until you choose Update Source Files.

The chat window (<kbd>⌘J</kbd>) is the exception. That’s a full Codex session in your project folder, so it edits files directly, with whatever permissions your Codex config gives it.
</details>

<details>
<summary><b>What if I only have the PDF?</b></summary><br>

You can still comment and get rewrites, drawn over the original text. There’s no source to typeset, so you won’t get a new PDF.
</details>

<details>
<summary><b>Does it work with Overleaf?</b></summary><br>

There’s no sync. Download or clone the project and open the folder.
</details>

<details>
<summary><b>Does it speak Chinese?</b></summary><br>

Yes. Papers can be in Chinese, and the interface comes in Simplified and Traditional Chinese. Switch it in Settings → General.
</details>

<details>
<summary><b>Why “Galley”?</b></summary><br>

Galley proofs were the long trial sheets a printer sent back for the author to scribble on.
</details>

<br>

Everything else is in the [guide](docs/guide.md), including every [shortcut](docs/guide.md#shortcuts) and how to [build Galley yourself](docs/guide.md#development). If something is wrong or missing, [open an issue](https://github.com/Si1entPe661e/Galley/issues).
