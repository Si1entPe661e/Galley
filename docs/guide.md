# Guide

- [Shortcuts](#shortcuts)
- [Comments](#comments)
- [Skills](#skills)
- [Reading the changes](#reading-the-changes)
- [Versions](#versions)
- [Chat](#chat)
- [Where things are stored](#where-things-are-stored)
- [Development](#development)

## Shortcuts

| To do this | Use |
| --- | --- |
| Open a folder | <kbd>⌘O</kbd> |
| Comment on text | Select it and start typing, then <kbd>↩</kbd> |
| Highlight / underline / strike through | <kbd>⇧⌘H</kbd> / <kbd>⇧⌘U</kbd> / <kbd>⇧⌘X</kbd> |
| Select text without commenting | <kbd>⇧⌘T</kbd> |
| Comment on a figure or table | <kbd>⇧⌘R</kbd>, then drag a box |
| Mention a skill or a file | <kbd>@</kbd> in a comment |
| Submit all comments | <kbd>⌘↩</kbd> |
| Before / After / Side by Side | <kbd>⌘1</kbd> / <kbd>⌘2</kbd> / <kbd>⌘3</kbd> |
| Preview, typeset and without marks | <kbd>⌘4</kbd> |
| Previous / next change | <kbd>⌘[</kbd> / <kbd>⌘]</kbd>, or <kbd>←</kbd> <kbd>→</kbd> while a change is open |
| Pick an option | <kbd>1</kbd> to <kbd>9</kbd>, or <kbd>0</kbd> for the original |
| Get more options | <kbd>⌘R</kbd> |
| Previous / next version | <kbd>⌥⌘↑</kbd> / <kbd>⌥⌘↓</kbd> |
| Update your source files | <kbd>⌘S</kbd> |
| Export the PDF | <kbd>⇧⌘E</kbd> |
| Chat / new chat | <kbd>⌘J</kbd> / <kbd>⌘N</kbd> |
| Zoom / fit width | <kbd>⌘=</kbd> <kbd>⌘-</kbd> / <kbd>⌘0</kbd> |
| See every shortcut | <kbd>⌘/</kbd> |

Open the folder that holds your paper, not the PDF by itself, so Galley can find the TeX. In the file list, a click opens a PDF or a folder, and a double-click opens any other file in its default app. Right-click a file to open it in its default app, PDFs included, or to show it in Finder. Double-click "Project root" to come back to where you started.

Drag the edge of any panel to resize it, and double-click the edge to reset it. The button at the bottom left switches between automatic, dark and light. In the dark, PDFs are inverted too: hues stay the same, white is capped at a light gray, and photos are only dimmed. The files don't change.

## Comments

The tools at the right edge of the page set how your marks look: highlight, underline or strikethrough, in one of eight colors. Galley remembers the last ones you used. While a comment is open they change that comment, so you can also click an old mark and give it another color. If you strike something out and leave the comment empty, Codex deletes it.

Comments are numbered from the top of the page down, and the same numbers run down the left margin of the page. Codex sees the numbers and the colors too, so "same as 3" or "shorten everything in green" works. Adding a comment further up shifts the numbers below it.

To get several versions of a sentence, raise the number next to the dice in the comment box, or ask for them in the comment itself. If the comment is a question, you get an answer in place of an edit.

You can comment in any view, on either side. Everything goes to the current version and is submitted together. If you comment on a sentence that has already been rewritten, the comment follows the rewritten one. When several comments land on the same sentence they become one edit, and if they disagree, the later one wins.

"Overall instructions", above the Submit button, apply to the whole batch. Without any comments they apply to the whole paper, so "translate all tables into English" is enough on its own.

### Groups

To give one instruction to some of the comments, click Group next to the Submit button. Pick comments in the list or on the page, or click a color or a kind of mark to take all of them at once, then write the instruction. The comments keep what you wrote on each of them, and a comment can be in more than one group.

A group can also have a name. Without one it goes by a letter. The name shows under each comment in the list and in the right margin of the page, next to a dot in the color of the mark, and Codex knows it too, so the overall instructions can say "leave the Tone group for later".

You can create a group before it has any comments. Once there is one, the comment box lists your groups, and you click the ones the comment belongs to. The next comment starts with the same groups selected. Click an existing mark to change its groups. The + saves the comment and starts a new group with it.

A comment in a group doesn't need any text of its own. Struck-out text in a group with an instruction follows that instruction and isn't deleted.

Groups are listed above the overall instructions. Click one to change it. A group that is still empty when you submit moves on to the new version.

### Skills and files

Type <kbd>@</kbd> in a comment or in the overall instructions to bring in a skill or a file from the paper's folder, for example "rewrite with @humanizer" or "add the sample size from @notes/data.md". A mention in a comment counts for that comment, one in a group for that group, and one in the overall instructions for all of them. Rerolls use the same mentions. Files can be text, images or PDFs.

## Skills

The puzzle piece at the bottom left lists the skills Codex can use, including the ones that belong to the project. Switch one off and Codex stops using it everywhere, not only in Galley. Click a skill to read its description, open it or show it in Finder.

Above the list are a few skills for writing, each with a link to its GitHub page. Click the heading to fold them away.

## Reading the changes

Blue boxes are rewrites and additions, red boxes are deletions, and gray boxes are places where you kept the original. A number in the margin means there are several options.

| Change | How it looks |
| --- | --- |
| Deleted | The old words, struck through |
| Replaced or added | New words in color, old words struck through. If both don't fit, only the new ones are shown |
| Formatting only | Dotted underline |
| Equation, table or figure | Replaced with the new one. If it had to shrink to fit, or in Before, point at it to see it at full size |

In Side by Side both pages scroll and zoom together. The lock at the bottom separates them.

## Versions

Right-click a version to rename it, export its PDF, update your source files with it, or delete it.

To select more than one, hover over a version and click the circle at the end of its row. <kbd>⌘</kbd>-click and <kbd>⇧</kbd>-click work as well, and <kbd>Esc</kbd> clears the selection.

**Compare** uses the earliest version as the base. Each version gets a line style: solid, dashed, dotted, dash-dot, dash-dot-dot, long dash, then the same six again but thicker. The legend on the right counts how many places each version changed since the versions' common ancestor. Where several versions changed the same place, the margin shows all their lines.

**Merge** sends Codex every difference between the versions, plus your instructions if you wrote any. It settles differences in wording by itself. Differences in substance, such as numbers or conclusions, come back to you as questions in Chat. The result is a new version, and you can still open any change in it and switch to the other wording.

## Chat

Chat is a Codex session running in your project folder. It can run commands and change files. If it changes the paper's TeX, Galley records the result as a new version, with the same Before and After views as any other.

Permissions come from `~/.codex/config.toml`. If you haven't set any, Codex can write inside the project folder and has to ask before it goes outside.

The "Galley prompt" in Settings is sent along with every chat as developer instructions, starting with your next message. Leave it empty to send nothing.

## Where things are stored

Versions are in `.galley/` inside the paper's folder. Up to version 0.5.9 the folder was called `.zhupi/`, and Galley renames it when you open the paper. Compiling happens in `~/Library/Caches/Galley/`, so no `.aux` or `.log` files end up next to your paper. Figures and tables that the TeX reaches through `../` are found as well. Tables found that way can be edited too, and Update Source Files writes them back to where they are. If a script generates them, running it again replaces your changes.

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

- `src/main`: versions, TeX and SyncTeX, the Codex app-server client, chat, updates
- `src/shared`: getting prose out of TeX, diffs, aligning versions by sentence, the two interface languages
- `src/renderer`: the interface. `locate.ts` finds edits on the page, `marks.ts` typesets them into the old layout, and `flow.ts` matches positions between two PDFs

Branches, version numbers and releases are covered in [Releasing](releasing.md).
