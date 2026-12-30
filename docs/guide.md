# Guide

- [Getting started](#getting-started)
- [Shortcuts](#shortcuts)
- [Comments](#comments)
- [Skills](#skills)
- [Reading the changes](#reading-the-changes)
- [Reading in your language](#reading-in-your-language)
- [Versions](#versions)
- [Who did what](#who-did-what)
- [Chat](#chat)
- [Prompts](#prompts)
- [Where things are stored](#where-things-are-stored)
- [Development](#development)

## Getting started

The first screen shows whether Codex and LaTeX are ready. If one is missing, a button opens its official download page. Install it, come back to Galley, and the row updates without a restart. If you had a folder open before and macOS no longer lets Galley read it, there's a button for that as well.

The name on that screen is saved with every comment and edit you make. It starts out as the one on your Mac account. You can change it at any time, there or in Settings → General, and what you've already done changes with it.

If you'd rather read papers in your own language, choose it under Native language on the same screen. [Reading in your language](#reading-in-your-language) has the details.

"Try the Sample Paper" opens a two-page paper with a mistake in one sentence and too many words in another. A hint at the bottom tells you what to do next: mark the first one and say what's wrong, ask for three options for the second, submit, look at the edits and pick the option you want. The edits are real, so they need Codex and count toward your usage. You can close the hint at any point, or quit and pick up where you left off.

To see the screen again, choose Help → Get Started. The sample paper starts over if you closed the hint last time.

## Shortcuts

| To do this | Use |
| --- | --- |
| Open a folder | <kbd>⌘O</kbd> |
| Open a PDF in a new tab | <kbd>⌘T</kbd> |
| Next / previous tab | <kbd>⌃⇥</kbd> / <kbd>⌃⇧⇥</kbd> |
| Close the tab / the window | <kbd>⌘W</kbd> / <kbd>⇧⌘W</kbd> |
| Comment on text | Select it and start typing, then <kbd>↩</kbd> |
| Highlight / underline / strike through | <kbd>⇧⌘H</kbd> / <kbd>⇧⌘U</kbd> / <kbd>⇧⌘X</kbd> |
| Select text without commenting | <kbd>⇧⌘T</kbd> |
| Comment on a figure or table | <kbd>⇧⌘R</kbd>, then drag a box |
| Stick a note on the page | <kbd>⇧⌘N</kbd>, then click |
| Mention a skill, a file or a comment in another paper | <kbd>@</kbd> in a comment |
| Delete the selected comment | <kbd>⌫</kbd> |
| Undo / redo | <kbd>⌘Z</kbd> / <kbd>⇧⌘Z</kbd> |
| Submit all comments | <kbd>⌘↩</kbd> |
| Before / After / Side by Side | <kbd>⌘1</kbd> / <kbd>⌘2</kbd> / <kbd>⌘3</kbd> |
| Preview, typeset and without marks | <kbd>⌘4</kbd> |
| Original / translation | <kbd>⌘5</kbd> |
| Drag to translate, on or off | <kbd>⇧⌘L</kbd> |
| Previous / next change | <kbd>⌘[</kbd> / <kbd>⌘]</kbd>, or <kbd>←</kbd> <kbd>→</kbd> while a change is open |
| Pick an option | <kbd>1</kbd> to <kbd>9</kbd>, or <kbd>0</kbd> for the original |
| Get more options | <kbd>⌘R</kbd> |
| Previous / next version | <kbd>⌥⌘↑</kbd> / <kbd>⌥⌘↓</kbd> |
| Rename / delete the version | <kbd>⌥⌘↩</kbd> / <kbd>⌥⌘⌫</kbd> |
| Update your source files | <kbd>⌘S</kbd> |
| Save a version as a new TeX file | <kbd>⇧⌘S</kbd> |
| Export the PDF | <kbd>⇧⌘E</kbd> |
| Chat / new chat | <kbd>⌘J</kbd> / <kbd>⌘N</kbd> |
| Zoom / fit width | <kbd>⌘=</kbd> <kbd>⌘-</kbd> / <kbd>⌘0</kbd> |
| See every shortcut | <kbd>⌘/</kbd> |
| See the shortcuts next to their buttons | Hold <kbd>⌘</kbd> |

Open the folder that holds your paper, not the PDF by itself, so Galley can find the TeX. In the file list, a click opens a PDF or a folder, and a double-click opens any other file in its default app. Right-click a file to open it in its default app, PDFs included, or to show it in Finder. Double-click "Project root" to come back to where you started.

Each PDF you open gets a tab. The tabs appear above the page as soon as there are two, and they're still there the next time you start Galley. The + next to them opens a PDF from anywhere on your Mac. Its comments are saved next to it, in a `.galley` folder of its own. If a tab belongs to another project, the sidebar switches to that project with it. <kbd>⌃⇥</kbd> goes to the next tab. Right-click a tab to close all the others.

Click the project's name at the top of the sidebar to switch to another one. The same menu archives or deletes the project you have open, and Galley goes on to the next one in the list. An archived project keeps everything and waits under Archived until you open it again. Deleting takes a project off the list. The paper's own files are never touched, and its versions and comments stay in the folder too, unless you tick the red box. Then they go to the Mac's Trash, as a folder named after the project, such as `paper.galley`. To get them back, put that folder in the paper's folder again, rename it to `.galley` and open the project.

Drag the edge of any panel to resize it, and double-click the edge to reset it. The button at the bottom left switches between automatic, dark and light. In the dark, PDFs are inverted too: hues stay the same, white is capped at a light gray, and photos are only dimmed. The files don't change.

Settings → Appearance has a few themes, such as Tokyo Night and Solarized. Each comes in light and dark. In the dark, PDF pages take on the theme's colors as well.

If white pages are hard on your eyes, pick a paper color under PDF Pages on the same screen: cream, yellow, green, blue or gray. It works with any theme and only affects how pages look in Galley, not the PDFs you export.

The tools at the right edge of the page can stay out of the way. With "Hide tools automatically" on, also under Appearance, they appear when you point near the edge. With "Show colors only when needed" on, the colors leave the bar and open next to it when you pick a tool or point at one.

## Comments

The tools at the right edge of the page set how your marks look: highlight, underline or strikethrough, in one of eight colors. Galley remembers the last ones you used. The comment box has the same choices, but there they only change the comment you're on, so you can also click an old mark and give it another color. If you strike something out and leave the comment empty, Codex deletes it.

When there's nothing to select, such as "add a sentence on the sample here", use a sticky note: pick the last tool, click a spot on the page and write. Codex gets the lines around the note and works out whether to add something there, change what's next to it, or answer you. In an empty margin the note shows its text. Where there's no room it shrinks to its number, and you point at it to read it. Drag a note to move it. When the paper is typeset again, the note stays with the lines it was next to.

To delete a comment, click its mark or its row in the list and press <kbd>⌫</kbd>. Once you've started typing in the comment box, <kbd>⌫</kbd> only deletes text. The arrows below the colors undo and redo what you did to comments and groups, deleting included. Submitting starts the history over.

Comments are numbered from the top of the page down, and the same numbers run down the left margin of the page. Codex sees the numbers and the colors too, so "same as 3" or "shorten everything in green" works. Adding a comment further up shifts the numbers below it.

To get several versions of a sentence, raise the number next to the dice in the comment box, or ask for them in the comment itself. If the comment is a question, you get an answer in place of an edit.

You can comment in any view, on either side. Everything goes to the current version and is submitted together. If you comment on a sentence that has already been rewritten, the comment follows the rewritten one. When several comments land on the same sentence they become one edit, and if they disagree, the later one wins.

"Overall instructions", above the buttons for submitting, apply to the whole batch. Without any comments they apply to the whole paper, so "translate all tables into English" is enough on its own. If some of the edits couldn't be applied, Changes says how many and in which files.

### Groups

To give one instruction to some of the comments, click Group, to the left of Submit & Advance. In a narrow sidebar it's an icon. Pick comments in the list or on the page, or click a color or a kind of mark to take all of them at once, then write the instruction. The comments keep what you wrote on each of them, and a comment can be in more than one group.

A group can also have a name. Without one it goes by a letter. The name shows under each comment in the list and in the right margin of the page, next to a dot in the color of the mark, and Codex knows it too, so the overall instructions can say "leave the Tone group for later".

You can create a group before it has any comments. Once there is one, the comment box lists your groups, and you click the ones the comment belongs to. The next comment starts with the same groups selected. Click an existing mark to change its groups. The + saves the comment and starts a new group with it.

A comment in a group doesn't need any text of its own. Struck-out text in a group with an instruction follows that instruction and isn't deleted.

Groups are listed above the overall instructions. Click one to change it. A group that is still empty when you submit moves on to the new version.

### Skills and files

Type <kbd>@</kbd> in a comment or in the overall instructions to bring in a skill or a file from the paper's folder, for example "rewrite with @humanizer" or "add the sample size from @notes/data.md". A mention in a comment counts for that comment, one in a group for that group, and one in the overall instructions for all of them. Rerolls use the same mentions. Files can be text, images or PDFs.

You can also point at a comment in another paper, to show Codex how something is done well there. Open that paper in a tab and comment on the passages you like. Back in your own paper, type <kbd>@</kbd> and choose the other one. Its comments are listed with their number, kind, color and group. Go through them with <kbd>↑</kbd> and <kbd>↓</kbd>, and a picture of each place appears next to the menu. Type a number, or a word from the comment, to narrow the list. <kbd>↩</kbd> puts the reference in, as in "open like @Smith.pdf#3". Whole Paper at the end of the list refers to all of it.

Codex reads the passage you marked, the paragraph around it, your comment and the group it's in, and sees the picture if you drew a box. It's told to learn from the passage and not to copy it. If you change the comment later, the next submission uses the new text. The number stays the way you wrote it, even if the other paper's comments are renumbered. Your paper keeps a copy, so the reference still works when the other one is moved or deleted. In the list of comments, click a reference to go there.

## Skills

The puzzle piece at the bottom left lists the skills Codex can use, including the ones that belong to the project. Switch one off and Codex stops using it everywhere, not only in Galley. Click a skill to read its description, open it or show it in Finder.

Above the list are a few skills for writing, each with a link to its GitHub page. Click the heading to fold them away.

## Reading the changes

Blue boxes are rewrites and additions, red boxes are deletions, and gray boxes are places where you kept the original. A number in the margin means there are several options.

| Change | How it looks |
| --- | --- |
| Deleted | The old words, struck through |
| Replaced or added | New words in color, old words struck through. If both don't fit, only the new ones are shown |
| Wording with commands from your paper or from packages | The whole paragraph as it's printed in the new PDF, with the new words highlighted. The old words are in Before |
| Formatting only | The new look. A dotted underline where it's hard to spot |
| Equation, table or figure | Replaced with the new one. If it had to shrink to fit, or in Before, point at it to see it at full size |

After usually keeps the old page and puts each edit in its place. Until the new PDF is ready, Galley sets the words itself. Then it checks them against the PDF, and where the two differ, the paragraph from the PDF takes their place.

The old page can't hold the edits when the layout of the whole paper changes, for example new headers and footers, or one column turned into two. In that case, and when most of the changes are whole tables, After shows the newly typeset PDF, with boxes around the changes and new words highlighted. Changes to the page layout have no box of their own. They're in the list on the right as Columns, Headers and footers, Margins and so on, and Side by Side is the easiest way to see what they did.

The list on the right names a change in a table or figure by its number and caption, such as "Table 8 · Sample by opening cohort", and shows which cells changed. A change that came from a comment shows the comment first. Click a change to go to it.

In Side by Side both pages scroll and zoom together, and the text you're reading stays level. Where one side has more, the other waits. The lock at the bottom separates them. To line up two places yourself, unlock, scroll one side until they're level, and lock again.

## Reading in your language

The translation is there to help you read and revise. The paper itself, its versions and the PDFs you export stay in the original language.

Choose your native language under Get Started or in Settings → General. The Translate button at the top has three ways to read a paper:

| Choose | What you see |
| --- | --- |
| Translation Below | Each paragraph, with its translation underneath. The page grows to make room |
| Translation Only | The translation in place of the text, in the same layout |
| Original and Translation | Two pages that scroll together, the original on the left |

<kbd>⌘5</kbd> goes back to the original, and from there to the one you used last. Captions are translated. Equations, tables, figures, author names and the list of references stay as they are.

Papers are translated into your native language, and papers already written in it into English. To change that, choose a language under Translate Into in the same menu. Galley remembers it for other papers in that language, until you change your native language.

Before, After and Side by Side work the way they do without a translation, and edits are marked on the translation as well. Side by Side already has two pages, so there the translation goes below each paragraph. If you choose Original and Translation, you see After with its translation next to it.

You can comment on either text. Select something in the translation, and the comment goes on the sentences it translates.

To translate only a few words, select them and click the translate button in the comment box. With the Select Text tool there's no comment box, so the button appears next to the selection. That works in Chat too.

To look up one passage after another, switch on Drag to Translate, below the tools at the right edge, or press <kbd>⇧⌘L</kbd>. Now everything you drag across is translated right away, whichever tool is selected, and with the Area tool so is the text in the box you draw. Nothing is added to your comments. Move the pointer away and the translation closes.

Codex does the translating, so it counts toward your usage. It uses a cheaper model than the one that edits your paper, if your account has one, and you can choose another under Settings → Codex. It translates the pages you're looking at and the ones around them, and keeps the result on your Mac. Each sentence is translated once, even if it appears again in the next version.

If you want certain terms translated a certain way, or a different tone, change the translation prompt under Settings → Prompts. The pages in front of you are translated again. The earlier translations are kept, so going back to the old prompt costs nothing.

## Versions

Right-click a version to rename it, export its PDF, update your source files with it, save it as a new TeX file, or delete it.

If you change the TeX in another app, Galley makes it a version when you come back to the window, and your open comments move along with it. Change it a few more times before you do anything with that version and it stays one version, with every change in its history. If you undo the change, or switch back to another Git branch, Galley and your comments go back too. While you're writing something, the page stays where it is until the next time you come back. A PDF without TeX gets a new version the same way when the file is replaced and you have already worked on the old one.

Update Source Files writes the version's TeX into your folder. If something there would be overwritten that isn't in any version, Galley records it as a version first, and the question names the versions with changes from another app that this one doesn't include, and those whose changes you had undone and this one would bring back. Files keep their encoding and line endings, and the ones the paper doesn't use are left alone. Outside the paper's folder, it only writes files that are already there and that your TeX reads. In a file that isn't UTF-8, Codex writes new characters as TeX commands. If an edit needs more than that, such as Chinese in a GBK file, Galley asks you to save the file as UTF-8 first.

The file icon in front of a version's name means the TeX in your folder is that version. It's at the original to begin with. Press <kbd>⌘S</kbd> on another version, confirm, and it moves there. The version that was in your folder is still in the list, so you can go back by updating from that one. If you've edited a version in place since you last updated, the icon is fainter.

Save as New TeX leaves your files alone and writes the version next to them, as `main-v3.tex` for example. Figures and unchanged chapters are shared with the original. Changed chapters are saved under new names as well, such as `intro-v3.tex`, and the new main file uses those. Save it in the same folder as the main file, so that it finds the figures.

Under each version's name is what you asked for, in your own words. A merge says which versions it brought together. On the line beside the names, a dot is one version and a capsule is a group.

Deleting a version also deletes the ones made from it. They go to Settings → Recently Deleted, and Restore brings them all back, along with any deleted version they were made from. After 30 days they move to the Mac's Trash, and Move All to Trash does it right away. There you'll find a folder with the PDF, the TeX files and the comments of each version. If you delete the wrong version, you can also click Undo in the message that appears.

To select more than one, hover over a version and click the circle at the end of its row. <kbd>⌘</kbd>-click and <kbd>⇧</kbd>-click work as well, and <kbd>Esc</kbd> clears the selection.

**Compare** uses the earliest version as the base. Each version gets a line style: solid, dashed, dotted, dash-dot, dash-dot-dot, long dash, then the same six again but thicker. The legend on the right counts how many places each version changed since the versions' common ancestor. Where several versions changed the same place, the margin shows all their lines.

**Merge** sends Codex every difference between the versions, plus your instructions if you wrote any. It settles differences in wording by itself. Differences in substance, such as numbers or conclusions, come back to you as questions in Chat. The result is a new version, and you can still open any change in it and switch to the other wording.

### Staying on a version

Submit & Advance makes a new version. To go over the same version once more, click Stay instead: Codex edits it, and the list keeps its one row. The original always stays as it was, so the first submission makes a version either way.

Once a version has been edited in place, a clock appears at the top right. It opens the version's history, a small window with the version's name on it. Every submission is listed there with what you asked for and the time, the latest at the top. Click one to look at the paper as it was then. Restore, at the end of the row, adds that state to the top as a new entry. The ones in between stay, so you can go back to them too. Comments you haven't submitted come along, whichever entry you wrote them on. Until then, a number next to an entry says how many are waiting there, and the clock has a dot.

Drag the window by its title, and close it with <kbd>Esc</kbd>. It makes way while you write a comment or have a change or Chat open.

Above the list of changes you can switch between the latest edit and everything the version changed. Compare, merge, export and Update Source Files use the version as it is now.

If you submit from an older entry, you get a new version that starts from there. A version made earlier from another one doesn't change when that one is edited in place.

If a submission fails, Withdraw takes it back, whether it stayed or advanced, and its comments wait to be submitted again.

If you'd rather stay by default, switch off "Advance to a new version on submit" in Settings → General. The two buttons then trade places. <kbd>⌘↩</kbd> always does what the large one says.

### Groups of versions

Versions that belong together share one row, which looks like a small stack of cards and says which versions are in it, such as "Versions 2–6". There are two kinds: a few small edits in a row, and a merge together with the versions that went into it. Click the row to see everything the group changed: Before is the paper as it was before the first version, After is the result of the last one. You can comment there as on any version. The arrow at the end of the row opens the group, and each version in it can be viewed by itself. Grouping only changes how the list looks. The versions stay separate.

When you submit another edit, the row stays one row and you see the new edit by itself. Above the list of changes you can switch between that version and the whole group. To pick another option for a change, switch to the version.

A group ends when you update your source files or give its last version a name, and the next edit starts a new one. It also ends at a merge, and at a version that failed, so you can always see that one and retry it. Branches made from an older version start their own groups too. To change a group, right-click a version and choose Start a New Group Here or Join the Group Above, or select versions that follow one another and click the stack button. Right-click the group itself to name it, ungroup it, or delete it. Deleting a merged group deletes the merge and puts the versions that went into it back in the list. If you ungroup one, Fold Merged Versions in the merge's own menu puts it back together.

## Who did what

Once a second person has worked on a paper, a small circle next to every comment, group, edit and version shows whose it is, on the page as well as in the lists. It holds the first letter of the name. Point at it to read the whole name. If two people share a first letter, the one who joined later gets another letter too. The color goes with the person, not with the color of the mark. Until then the paper looks the way it always has.

An edit belongs to whoever submitted it. After a merge, what only one person had changed is still theirs. What several people had changed, or Codex put in new words, goes to whoever merged. When you look at a whole group or compare versions, a place that several people changed shows all of them.

If you use two Macs, give yourself the same name on both and you count as one person. Work from 0.6.4 and earlier was saved without a name, so it has no circle.

## Chat

Chat is a Codex session running in your project folder. It can run commands and change files. If it changes the paper's TeX, Galley records the result as a new version, with the same Before and After views as any other.

Permissions come from `~/.codex/config.toml`. If you haven't set any, Codex can write inside the project folder and has to ask before it goes outside.

What you write under Chat in Settings → Prompts is sent along with every chat as developer instructions, starting with your next message. Leave it empty to send nothing.

## Prompts

Settings → Prompts has the prompts Galley sends to Codex, in full:

| Prompt | Used for |
| --- | --- |
| Revise | Comments and requests for the whole paper |
| Reroll | More options for one change, sent together with Revise |
| Long Papers | Settling terms and wording first when a request covers a long paper |
| Merge | Merging versions |
| Translate | Translating pages and selected text |
| Chat | Your own instructions for Chat, empty to begin with |

Edit the text and it's used from the next request on. Galley fills in what's in braces: `{source language}` and `{target language}` for translations, `{count}` for the number of options. The buttons below the text insert them. Your paper, the comments and the files you mention are attached to every request, so the prompt doesn't have to include them.

Part of each prompt describes the format Galley needs the answer in. If you replace the whole text and leave that part out, Galley adds it at the end. Restore Default, or clearing the text, brings back the original.

## Where things are stored

Versions are in `.galley/` inside the paper's folder, so they're still there after you switch to another project, and they come along if you move the folder. Up to version 0.5.9 the folder was called `.zhupi/`, and Galley renames it when you open the paper. Compiling happens in `~/Library/Caches/Galley/`, so no `.aux` or `.log` files end up next to your paper, and a `.bbl` you edited by hand stays the way it is. Figures and tables that the TeX reaches through `../` are found as well. Tables found that way can be edited too, and Update Source Files writes them back to where they are. If a script generates them, running it again replaces your changes.

Galley keeps earlier copies in `.galley/backup`. If a paper's versions can't be read, it goes back to the last copy that can and tells you which one. If they can't be saved, because the disk is full for example, it tells you too, and asks before you quit.

You don't have to update Galley on all your Macs at once. A new version opens the papers of the old ones, back to 0.5.4, and an older one keeps what a newer one added. If it can't, it asks you to update and leaves the paper alone.

If your folder is in iCloud Drive or Dropbox and you work on the paper on two Macs, or someone else does, the comments, edits and versions from both sides end up in one history. Where both changed the same thing, you keep yours, and Galley tells you that the other copy is in `.galley/backup`. Both Macs need 0.7.0 or later for that.

To keep versions somewhere else, such as an external disk, choose a folder in Settings → Storage. Each project gets its own subfolder there. The paper you have open moves right away, and the others move the next time you open them. If you rename or move a paper's folder, Galley finds its versions there again by the PDF, as long as that hasn't changed in between. If the disk isn't connected, the paper won't open until it is. A `.galley` that other people work in too stays in the project, once they have 0.7.0 or later.

Translations are in `~/Library/Application Support/Galley/translations`, one file per language and translation prompt.

Settings → Storage also shows how much space each project takes, and the translations. Clearing the build cache is safe, but the next compile takes longer. Clear the translations and Galley translates again the next time you read.

Logs are in `~/Library/Logs/Galley/`: what Galley sent to Codex and got back, every TeX run with its output, and what you did in the app. They contain text from your papers, so look through them before you send them to anyone. Sign-in details and your answers to Codex's questions are left out. Logs older than 14 days are deleted, and so are the oldest ones once they add up to 60 MB. Settings → Logs shows the latest entries.

Galley looks for updates every few hours and downloads them in the background. Click Update at the bottom left when it appears, or quit and reopen. You can also check by hand with Galley → Check for Updates.

## Development

```bash
pnpm install
pnpm start          # run from source
pnpm run check      # types
pnpm test           # all tests, no windows; ZHUPI_LIVE=1 adds the ones that use the real Codex
pnpm run package    # release/Galley-<version>.dmg
```

`pnpm test` takes file name fragments, for example `pnpm test text. merge.`.

Most of the icons are Apple's SF Symbols, which are licensed for use in apps and not for passing on, so they aren't in the repository. The first build takes them from macOS. That needs Apple's command line tools, which `xcode-select --install` installs. Before you add a symbol, look it up in the SF Symbols app: some may only stand for an Apple product or feature. `translate` is one of them, so Galley draws its own in `src/renderer/icon.tsx`.

- `src/main`: versions, TeX and SyncTeX, the Codex app-server client, chat, updates
- `src/shared`: getting prose out of TeX, diffs, aligning versions by sentence, the interface text in English, Simplified and Traditional Chinese
- `src/renderer`: the interface. `locate.ts` finds edits on the page, `marks.ts` typesets them into the old layout, and `flow.ts` matches positions between two PDFs

What's in `.galley`, and how older and newer versions of Galley get along, is in [The .galley format](format.md). Read it before you change anything that gets saved.

The film and pictures in the README are taken from the app. After a visible change, build it and run `node scripts/demo/make.mjs` to make them again, or add `stills` for the pictures only. No window opens. It needs ffmpeg, webp, TeX and Chrome.

Branches, commit messages, version numbers and releases are covered in [Releasing](releasing.md).
