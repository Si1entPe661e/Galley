<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><img src="docs/images/icon.png" width="88" alt=""></a>
</p>
<h1 align="center">Galley</h1>
<p align="center">Mark up your paper the way you would on a printout.<br>Get it back revised.</p>
<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><img src="https://img.shields.io/github/v/release/Si1entPe661e/Galley?label=release&color=d06a45" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/macOS-13%20or%20later-5e93c9" alt="macOS 13 or later">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-7d9260" alt="License: AGPL 3.0"></a>
</p>
<p align="center">
  <a href="https://github.com/Si1entPe661e/Galley/releases/latest"><b>Download for Mac</b></a> &nbsp;·&nbsp;
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#your-first-round">Your first round</a> &nbsp;·&nbsp;
  <a href="docs/guide.md">Guide</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">What’s new</a>
</p>

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/film-dark.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/film-light.webp">
  <source type="image/avif" media="(prefers-color-scheme: dark)" srcset="docs/images/film-dark.avif">
  <source type="image/avif" srcset="docs/images/film-light.avif">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/film-dark.webp">
  <img src="docs/images/film-light.webp" width="100%" alt="A pencil circles a sentence on a printed paper and writes “too long” next to it. The same is then done in Galley: two sentences get a short comment each, three more are grouped under one, and another calls in a skill. After a coffee the paper is back with the sentences rewritten in place. One of three wordings is picked, a table gets its significance stars, and the page is read in Chinese, Japanese, Korean, German, French and Spanish.">
</picture>
</p>

You print the paper, take a pen and write in the margin: *too hedgy*. *Say this in half the words*. *Does this match the table?* That part goes quickly. Working it all into the TeX afterwards is what eats the evening.

In Galley you do the first part on screen, and Codex does the second. Mark what bothers you, submit the pile and go do something else. The paper comes back typeset, with every change marked on the page you were reading.

## Features

- Comment on the PDF itself. Select a sentence, type what bothers you, and Galley finds the place in the TeX.
- Write the way you’d scribble in a margin. “Too hedgy” is enough. If you ask a question, you get an answer and the text stays as it is.
- Group the comments that need the same thing, and write one instruction for all of them.
- Type <kbd>@</kbd> to bring in a writing skill you like, or a file from the paper’s folder.
- Draw a box around a table, figure or equation and say what’s wrong with it. Stick a note where something is missing.
- Mark up the whole paper, submit once and go do something else.
- See each change where it happened, on the page you already know, with the old words crossed out and the new ones in color.
- Ask for several wordings and pick the one you like, or keep your own.
- Read the paper in your own language, in any of 21. Comment on a translated sentence and the original gets fixed.
- Be bold. Every version is kept, you can merge the best parts of two, and your `.tex` files stay as they are until you press <kbd>⌘S</kbd>.
- Share the folder with a coauthor over Dropbox or iCloud Drive, and see who wanted what.
- Free and open source. Edits run on the Codex account you already have.

## Say it the way you’d say it

A few words are enough. These are real comments on the paper in the film, and what came back.

| You write | You get |
| --- | --- |
| Cut the throat-clearing | <del>It is very important to note that the</del> The effect is concentrated among homes that were quiet before the opening<del>, and that it is not present</del> and is absent for homes that were already noisy. |
| Say this in half the words | Three rewrites to pick from. One of them: “Researchers have long studied noise exposure among the many people who live near airports.” |
| Too hedgy | <del>We think that this assumption is maybe reasonable because the contour was drawn by</del> The engineering model used to draw the noise contour excluded housing data, lending support to the parallel-trends assumption. |
| Rewrite with @humanizer | <del>This pattern is consistent with the idea that households adapt to noise, or that households who are sensitive to noise had already sorted away from the noisy neighborhoods.</del> Households may have adapted to the noise, or those most sensitive to it may already have moved away from noisy neighborhoods. |
| Add significance stars | −0.042<sup>\*\*\*</sup> where the table said −0.042, the same in the other two columns, and a line under it that says what the stars mean. |
| Does 0.61 square with Table 1? | An answer, and no edit: “A decline of 0.61 percent per decibel would imply an average exposure increase of about 6.9 decibels. The manuscript does not report that increase.” |

## Mark it up

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/groups-dark.webp">
  <img src="docs/images/groups-light.webp" width="49%" alt="Say it once for all of them. Three comments are selected and get one name, Tone, and one instruction: plain and sure of itself, like the abstract.">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/skills-dark.webp">
  <img src="docs/images/skills-light.webp" width="49%" alt="Call in a skill. A comment reads “Rewrite with @h”, and a menu offers the skills humanizer and academic-humanizer.">
</picture>
</p>

When the same thing is wrong in five places, you shouldn’t have to say it five times. Click Group, pick the comments one by one or take everything you marked in green, and write what they should all become. Give the group a name and you can refer to it later, as in “leave Tone for next time”.

A comment can also call in a skill, so a passage gets rewritten by rules you trust. Type <kbd>@</kbd> and choose one. Files from the paper’s folder work the same way: “add the sample size from @notes/data.md”. If you have no writing skills yet, Galley lists a few good ones with links to GitHub.

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/tables-dark.webp">
  <img src="docs/images/tables-light.webp" width="49%" alt="Tables, too. A table with a box around it and the comment “Add significance stars”, and below it the same table with the stars added.">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/notes-dark.webp">
  <img src="docs/images/notes-light.webp" width="49%" alt="Nothing to highlight? Leave a note. A yellow note in the margin next to a paragraph says “Say where the data come from”.">
</picture>
</p>

Draw a box around a table and say what it needs. It comes back typeset, and the list of changes tells you which cells are different. Figures and equations take comments too.

If something is missing, there’s nothing to highlight. Stick a note where it should go and say what you want there. Codex reads the lines around it and adds the text, or answers if you asked something.

## Read what came back

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/changes-dark.webp">
  <img src="docs/images/changes-light.webp" width="100%" alt="You never lose your place. A page of the paper with two sentences rewritten where they stood: old words struck through, new words in blue.">
</picture>
</p>

A rewritten sentence sits where the old one was. The page looks the way you remember it, and page 7 is still page 7, so you can read straight through and judge each change where it stands. To see the paper as it will print, press <kbd>⌘4</kbd>.

<br>

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/options-dark.webp">
  <img src="docs/images/options-light.webp" width="100%" alt="You get the last word. One sentence with its original and three rewrites side by side, the first one chosen.">
</picture>
</p>

Ask for three wordings and click the one you’d have written. If none of them is, say why and roll again, or keep your own sentence. The page changes as you choose, and you can change your mind next week.

<br>

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/translation-dark.webp">
  <img src="docs/images/translation-light.webp" width="100%" alt="Read it in your own language. The revised page in English with the same page in Chinese beside it, and the same edits marked on both.">
</picture>
</p>

Some days it’s easier to follow your own argument in the language you grew up with. Tell Galley which one that is, and it puts the translation under each paragraph, in place of the text, or on a second page beside it. Equations and figures stay where they are, and the edits are marked there too. Comment on a translated sentence and the English one gets fixed.

## Change your mind

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/compare-dark.webp">
  <img src="docs/images/compare-light.webp" width="100%" alt="Go back whenever you like. A list with the original and two versions made from it, and both versions compared on one page, with solid boxes for one and dashed boxes for the other.">
</picture>
</p>

Every round is kept, so you can be bold with the introduction and still have the careful one. Take an old version in another direction, lay the two over each other on the same page, and merge the parts you like from both. If they disagree about a number or a conclusion, you’re asked which one is right.

Your own files change when you press <kbd>⌘S</kbd>, and not before. If you’d rather not touch them at all, <kbd>⇧⌘S</kbd> saves the version next to them under a new name.

## Bring your coauthor

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/people-dark.webp">
  <img src="docs/images/people-light.webp" width="100%" alt="Bring your coauthor. A page with four comments, two by A and two by B, each marked with a small colored initial in the margin and in the list.">
</picture>
</p>

Keep the paper in Dropbox or iCloud Drive and you can both work on it. Your comments and theirs end up on the same page, each with a small initial, so you can see who wanted what. If you both worked at the same time, the two halves end up in one history.

## Stay up late

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/themes-dark.webp">
  <img src="docs/images/themes-light.webp" width="100%" alt="Easy on the eyes at 2 a.m. One window cut into four strips, each in a different theme: Rosé Pine, Gruvbox, Nord and Tokyo Night.">
</picture>
</p>

Pick one of eight themes. When it’s dark, the paper is dark too, and the figures keep their colors. If plain white is too much by day, give the pages a cream or green tint. The PDF you send out stays white.

## Install

1. Download the `.dmg` from the [latest release](https://github.com/Si1entPe661e/Galley/releases/latest) and drag Galley to Applications.
2. Open it. The first time, macOS refuses, because the app isn’t notarized. Go to System Settings → Privacy & Security and click Open Anyway.
3. Try the sample paper, or open the folder that holds yours.

You need a Mac with Apple silicon and macOS 13 or later, the [Codex CLI](https://developers.openai.com/codex/cli) with an account, and MacTeX or TeX Live. The first screen checks for both and links to whatever is missing. Galley keeps itself up to date.

## Your first round

1. Open the folder your paper is in, not just the PDF, so that Galley can find the TeX.
2. Select a sentence and start typing. <kbd>↩</kbd> saves the comment. Do that for everything that bothers you.
3. Press <kbd>⌘↩</kbd> to submit. You can watch the rewrites come in, or leave.
4. Go from change to change with <kbd>⌘[</kbd> and <kbd>⌘]</kbd>. Where there are several wordings, press <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd>, or <kbd>0</kbd> for your own.
5. Comment on the result and go again, or press <kbd>⌘S</kbd> to put it into your TeX files. <kbd>⇧⌘E</kbd> exports the PDF.

A few more keys worth knowing:

| | |
| --- | --- |
| <kbd>⇧⌘R</kbd>, then drag | Comment on a table, figure or equation |
| <kbd>⇧⌘N</kbd>, then click | Stick a note on the page |
| <kbd>⌘1</kbd> <kbd>⌘2</kbd> <kbd>⌘3</kbd> | Before, After, Side by Side |
| <kbd>⌘5</kbd> | Switch between the original and the translation |
| <kbd>⌘J</kbd> | Chat with Codex about the project |
| Hold <kbd>⌘</kbd> | Show the shortcut next to every button |

## Questions

<details>
<summary><b>What does it cost?</b></summary><br>

Galley is free. Edits and translations run on your own Codex login and count toward your plan’s limits. Translating uses a cheaper model if your account has one.
</details>

<details>
<summary><b>Where does my paper go?</b></summary><br>

To Codex, under your own account: the TeX, your comments and any files you mention in them. Versions, translations and logs stay on your Mac, or in the folder you share.
</details>

<details>
<summary><b>Will it mess with my files?</b></summary><br>

No. Comments and edits are kept next to the paper in a hidden `.galley` folder, or in a folder you pick in Settings. Your PDF and `.tex` files don’t change until you choose Update Source Files. Versions you delete can be restored for 30 days, and after that they’re in the Mac’s Trash.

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
<summary><b>Which languages does it know?</b></summary><br>

It translates papers into 21 languages, from Arabic to Vietnamese. The app itself comes in English, Simplified Chinese and Traditional Chinese. The paper can be in any language, and so can your comments.

Translating counts toward your Codex plan, but only for the pages you look at, and a sentence is only translated once.
</details>

<details>
<summary><b>Why “Galley”?</b></summary><br>

Galley proofs were the long trial sheets a printer sent back for the author to scribble on.
</details>

<br>

Everything else is in the [guide](docs/guide.md), including every [shortcut](docs/guide.md#shortcuts), the [prompts](docs/guide.md#prompts) Galley sends and how to change them, and how to [build Galley yourself](docs/guide.md#development). If something is wrong or missing, [open an issue](https://github.com/Si1entPe661e/Galley/issues).

## License

Galley is free software under the [GNU Affero General Public License, version 3](LICENSE), and comes without any warranty. You can use it, change it and pass it on. If you pass it on, or let people use a version you changed over a network, its source has to come with it under the same license.

It’s built with [Electron](https://github.com/electron/electron), [React](https://github.com/facebook/react), [PDF.js](https://github.com/mozilla/pdf.js), [KaTeX](https://github.com/KaTeX/KaTeX), [marked](https://github.com/markedjs/marked) and [zustand](https://github.com/pmndrs/zustand), each under its own license. Most of the icons are Apple’s SF Symbols. They belong to Apple, and Galley’s license doesn’t cover them.

Copyright © 2026 Si1entPe661e
