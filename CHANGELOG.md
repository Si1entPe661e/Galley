# Changelog

## Unreleased

## 0.8.2 - 2026-12-30

- File names use the full width of the sidebar and grow as you drag it wider. Before, a long name was cut to the same length however wide the sidebar was
- Long file names in tabs, menus and the `@` list keep their ending, so papers whose names start alike can be told apart. A short name is no longer cut to make room for its folder
- Comparing versions shows as much of their names as the toolbar has room for
- Group names can be 60 characters long. A long one no longer pushes the comment past the edge of the sidebar or runs under the tools beside the page
- Point at a project, version, group or comment that is cut off to see all of it
- Making the window narrower keeps the tab you are reading in view, and a sidebar that had to shrink with the window follows the pointer as soon as you drag its edge

## 0.8.1 - 2026-12-30

- Open several papers at once, each in its own tab. ⌃⇥ and ⌃⇧⇥ switch between them, and each paper comes back to the line, view and unsent text you left. A tab shows when Codex is working on its paper, and a dot when it's done
- Open a PDF from anywhere with the + next to the tabs or ⌘T. ⌘W closes the tab, and ⇧⌘W closes the window
- Learn from a paper you admire: comment on it in another tab, then type `@` in your own, choose the paper and pick one of its comments. The menu shows each comment's number, kind, color and group, and a picture of the place floats next to it as you go through them with the arrow keys. Codex gets the passage, your comment and the picture of a figure or table
- Click a comment you referred to, and Galley opens that paper at that place
- Archive or delete the project you have open, from the menu under its name. Archived projects move to Archived in the same menu, and opening one puts it back in the list
- Deleting a project takes it off the list and leaves its files alone. Tick the red box to move its versions and comments, the `.galley` folder, to the Trash as well
- Get Started covers more. The sample paper now also has you ask for three options, pick one and reroll, and the first screen plays through a grammar fix, a choice of wordings, a comment on a table and a translation
- Clicking a comment on the page while the right sidebar is hidden no longer pushes the whole window to the left

## 0.7.5 - 2026-12-29

- After marks only the words that changed and leaves the rest of the paragraph as it was printed. New text that doesn't fit in its old place is shown the way the new PDF has it. Before, it could be shrunk, cut off or printed over the lines around it
- A changed formula, table or figure has the size and place it has in the new PDF, and a picture that grows no longer covers the one below it. When something can't be placed cleanly on the old page, After shows the new PDF
- The frame around a change starts and ends with the changed words, and deleted words are crossed out where they were deleted. It works when the same words appear elsewhere on the page, when a figure or a page break cuts the sentence in two, and in captions and author lists
- A changed footnote is marked at the bottom of the page, where it is printed. A new one appears there too, and a removed one is crossed out
- A new author or affiliation shows in After, and is marked where the title page prints it
- An edit that changes only the source and prints the same, such as another citation command, leaves the page as it is and no longer crosses out words to write them again
- A new setting for a figure or table, such as its width, columns or image file, shows on that figure or table and no longer on unrelated text. Tables printed by a paper's own command are recognized too, and the frame no longer takes in the heading or text next to it
- Changes on landscape pages, in sideways tables and in turned labels are framed where they are printed. You can select their text, and a comment on them leads Codex to the right lines
- Taking out only a table's note crosses out the note and leaves the table as it is
- The list of changes shows what changed: formulas are drawn instead of printed as source, tables and figures have their right number, a changed picture shows its file name, a long passage starts just before the difference, and a long web address wraps
- References and citations read the way the PDF prints them, also with a paper's own commands and in languages other than English
- A comment dragged across pages quotes only the text you dragged over. Page numbers, running heads, footnotes and the figures in between stay out, and Copy gives the same text
- Galley keeps the line you're reading when you submit, open another version or switch between Before, After and Side by Side. As long as you don't scroll, going back takes you to where you were
- Picking another option in a version that already has later ones keeps the view and the open change, and pressing several numbers in a row makes one copy, not several
- Stop puts your overall instruction back in the box, in front of anything you've typed since. The same happens when a request can't be sent
- Your picks and notes for a merge conflict are kept until you send them, also after quitting
- Compare and Merge no longer miss a change that only splits a paragraph or indents code
- Crossing out text without a comment asks for one option and leaves the number you chose for other comments alone
- Long version names are shortened, and shown in full when you point at them
- Deleting a sentence, list item or equation row no longer splits the paragraph or breaks the equation, and several edits to one table no longer damage it. A percent sign in inline code stays a percent sign. If some edits can't be applied, Changes says how many and in which files
- Papers that come with only a `.bbl` keep their citations and reference list after an edit. TeX errors caused by an edit are shown even when a PDF came out, and typesetting no longer changes data files in the paper's folder
- When the TeX files or the PDF change in another app, your open comments and groups move along to the new version
- The question before Update Source Files names the changes it would leave out or bring back. Save as New TeX asks it too when you pick the paper's own file
- A damaged or tampered Galley record can no longer write or delete files outside the paper's folder, or freeze the app
- A full disk no longer destroys the PDF you are exporting over
- VoiceOver reads the text in tables and figures shown in After, and formulas everywhere
- The number of options in the comment box sits in its gray capsule again

## 0.7.4 - 2026-12-27

- After shows a change the way TeX prints it. Plain wording is still edited in place, with the old words crossed out. When a sentence uses a command from your paper, a package or a special symbol, its paragraph comes from the new PDF once that is ready, with the new words highlighted
- Colors, capitals and larger sizes show in After too. Before, there was only a dotted line under the old words
- When several changes add the same citation, each of them shows it the way it's printed. Before, some kept its key

## 0.7.3 - 2026-12-27

- The Translate button is always there, also when a paper is in your native language or you haven't chosen one. Papers in your own language are translated into English
- Translate and Preview have new icons, drawn in lines of the same weight
- Choose another language under Translate Into in the button's menu. Galley remembers it for the next paper in the same language
- The translate button next to selected words, and the one in the comment box, work in both directions too
- Drag to translate. Switch it on below the tools at the edge of the page, or press <kbd>⇧⌘L</kbd>, and whatever you drag across or draw a box around is translated on the spot, with no comment left behind
- Translation uses a faster, cheaper Codex model when your account has one, and no longer the one that edits your paper. Settings → Codex lets you pick another
- Settings → Prompts shows the prompts Galley sends to Codex in full: for revising, rerolling, long papers, merging and translating. Change any of them, or go back to the default. Blanks such as `{source language}` are filled in when the prompt is used. What was called Galley prompt is there too, under Chat
- Menus close by themselves when the pointer moves away, and stay open while it's on its way to them. The same goes for the lists in Settings and for the translation of selected words
- The rows of the comment box are the same height and line up, so the bottom one no longer looks oversized
- Hold <kbd>⌘</kbd> to see the shortcut of every button on the screen next to it. Add <kbd>⇧</kbd>, <kbd>⌥</kbd> or <kbd>⌃</kbd> to see only the ones that use it
- Settings → Appearance can keep the tools hidden until the pointer comes near the edge of the page, and show the colors beside them only when you pick a tool or point at one
- A small file icon in the version list shows which version the TeX files in your folder are. It starts at the original and moves when you update your source files
- Save as New TeX, or <kbd>⇧⌘S</kbd>, puts a version next to your paper under a new name and leaves your own files as they are. If the paper is split into several files, the changed ones get new names too, and the new main file uses them
- Click Group and the card opens upward to make room for the name, while the text box and the buttons stay where they are. Before, the whole panel jumped up and dropped back, and it did the same on Cancel
- When a change needs more room than the old text had, such as a longer sentence, a new equation or an extra table row, the text below moves down and the change appears at its normal size. Before, it was shrunk to fit
- Edits that only change the formatting, such as a word set in bold, show in After. Before, the page looked the same
- Commands you define yourself, such as `\newcommand{\risk}`, are typeset like the rest of the formula in After, in the options and in the list of changes. Before, their source code showed through
- Quotation marks, line breaks, web addresses and comments in the TeX read normally in the options and in the list of changes
- The box around a changed figure fits the figure on the page. It used to be too big, or missing, for PDF figures that were scaled down in the text
- The box around a changed table takes in all of it, also when the table has no line at the top or text runs beside it
- A sentence that goes on in the next column, after a figure or after an equation is marked as one, and page numbers and footnotes in between are left out
- Equations are marked in the right place in a PDF that was made on another computer, such as one from arXiv
- Changes to a footnote are marked at the bottom of the page, where the footnote is, and the footnote keeps its number
- Rewritten headings and titles stay bold, italic or centered, and use the blank space beside them before they get smaller
- A replaced sentence no longer cuts off the bottoms of the letters in the line above it
- A citation Codex adds appears the way it's printed as soon as the new PDF is ready, instead of as its key
- Lists are shown as they print, with their bullets and numbers
- In After, hats and other marks drawn over symbols are no longer missing, and an equation taken out of a sentence is crossed out like the words around it
- A change that only sets a length, such as the space between paragraphs, is shown as a layout change. Before, its numbers were printed over the page
- A paper that was just opening when macOS switched between light and dark sometimes kept the old page color. It follows the switch now
- Galley is free software now, under the GNU Affero General Public License, version 3

## 0.7.2 - 2026-12-26

- Read a paper in your own language. Choose your native language under Get Started or in Settings → General, and a Translate button appears above papers written in another one. The translation goes below each paragraph, takes the place of the text, or sits on a second page beside the original. Equations, figures and tables stay as they are
- It works in Before, After and Side by Side, with the edits marked on the translation too. Comment on a translated sentence and the comment is on the original one
- Select a few words to see just those translated, in the comment box or, with the Select Text tool, next to the selection
- <kbd>⌘5</kbd> switches between the original and the translation
- Translations are kept on your Mac, so the next version only needs the sentences that changed. Settings → Storage shows how much space they take
- Versions that leave Recently Deleted go to the Mac's Trash, as a folder with the PDF, the TeX files and the comments. Before, Galley deleted them for good
- Point at a button and it tells you what it does. Before, it repeated the name that was already on it
- With three versions compared in a small window, the toolbar no longer covers the Export button

## 0.7.1 - 2026-12-26

- You can now edit a version several times without making a new one. Click Stay, next to Submit & Advance, and the list keeps one row for that version. To stay by default, switch off "Advance to a new version on submit" in Settings → General
- A version edited this way has a history. The clock at the top right opens it: click an entry to see the paper as it was then, or Restore to go back to it. Restoring adds an entry and removes none, and comments you haven't submitted come along. A dot on the clock means some are waiting on another entry
- The Submit button is now called Submit & Advance. How many comments are waiting is next to the word Comments
- Text can be selected from the very first letter of a line, or from just beside it. Before, dragging from there often selected nothing. While you drag, the selection has the color the mark will have
- What you type under Overall instructions is still there after you quit
- When a submission fails you can withdraw it, and its comments and instructions wait to be submitted again. Before, you could only try again
- ⌘↩ does nothing when there's no Submit button to go with it. Before, pressing it while comparing sent your overall instructions to the wrong version
- In a paper without TeX, editing a sentence again replaces the last wording on the page. Before, the two were printed on top of each other
- The list of changes shows equations typeset. Before, it showed scraps of their source
- Files with Windows line endings keep them where a passage was edited. In files that aren't UTF-8, new text uses TeX commands for characters the file can't hold. If that doesn't work, as with Chinese in a GBK file, Galley asks you to save the file as UTF-8. Before, the file ended up in two encodings
- With a paper open on two Macs, a comment on a version the other Mac deletes brings the version back. An edit that's still being made stays when the other Mac takes it for interrupted and withdraws it. If one Mac picks another option for an edit the other has already built on, that edit stays as it was, and the other choice goes to the backup. Emptying Recently Deleted on one of them keeps the text the other may still need
- Some papers with several merges closed with an error whenever they were opened. They open again
- Chat opens in front of the tools at the edge of the page, and the Preview button shows when it's on
- Galley doesn't install an update that needs a newer macOS than yours

## 0.7.0 - 2026-12-25

- Comments, edits and versions are saved with the name of whoever made them. Yours starts out as the name on your Mac account, and you can change it under Get Started or in Settings → General. Once a second person has worked on a paper, a small circle with the first letter of their name shows who did what, on the page and in the lists. Point at it to read the whole name
- From this version on, a paper saved by a newer Galley opens in an older one, and the older one keeps what it doesn't know. If it can't, it asks you to update and leaves the paper alone. Papers from 0.5.4 and later still open
- Galley keeps earlier copies of a paper's versions in `.galley/backup`. If the current one can't be read, it goes back to the last good one and tells you. Before, the paper started over with no history
- When a folder in iCloud Drive or Dropbox is used on two Macs, the comments, edits and versions from both end up in one history. Before, the last one to save won. If both changed the same thing, yours stays and the other copy is in the backup. Both Macs need this version
- If versions can't be saved, because the disk is full or was unplugged, Galley says so, saves them once it can, and asks before you quit
- Update Source Files keeps files in Latin-1, GBK and other encodings byte for byte, apart from what the edits change. It leaves files alone that the paper doesn't use, and text that isn't in any version is recorded as one before it's overwritten. Before, accented letters could be damaged and changes made elsewhere lost
- Compiling no longer overwrites a `.bbl` you edited by hand, or figures the paper draws itself
- If your thesis uses `\includeonly`, the chapters it leaves out are left alone. A request for the whole paper used to edit them too, and Update Source Files saved those edits even though the PDF never showed them
- A comment you're still typing is kept when you submit, open another paper, close the window or quit, and when a new version comes in
- Papers and disks can be renamed or moved without losing versions kept outside the project, and a PDF can be renamed too
- Edits that finish while Galley is quitting are kept. An option that can't be applied goes back to the one before. A chapter that can't be read for a moment is no longer taken for a deleted one
- Content that Galley can't show closes that paper with a message. Before, the whole window went empty
- In Side by Side, the line you're reading is at the same height on both sides. Before, the pages drifted apart where a table had grown or text had been added, and locking them again didn't help. Two places you line up yourself now stay level after you lock the pages, and so does an edit you go to. With the pages locked, choosing another option and coming from Before or After keep your place
- Turning Preview on or off keeps the line you're reading at the same height, in After and in Side by Side, with the pages locked or not. If you have an edit open, its top stays where it is. Before, the page stayed at the same distance from the start of the paper, so text added further up pushed your line away
- When the words you comment on occur several times in the paper, Galley finds the right ones in the other PDF, also after you choose another option or open the paper again. Before, the comment could end up on another sentence there, and that page and line went to Codex

## 0.6.4 - 2026-12-24

- Movement in the app is smoother. When you show or hide a sidebar, go between Before, After and Side by Side, or zoom, the page moves from where it was to where it ends up. It used to jump there, sometimes with a flash of a very small page in between
- Going to an edit slides both pages together, and the options panel moves and resizes to the next edit without shaking. Scroll or press on the page partway and it stops where it is
- Panels, sheets, messages, sidebars, folders, lists and chat replies come and go smoothly
- Opening a paper or a version responds the moment you click. The row lights up and the old page makes way while the new one loads, and versions fade into each other in place
- Opening a paper is much faster on Macs where the shell takes a while to start. It used to wait for the shell each time
- The interface is also available in Traditional Chinese. Choose it in Settings → General
- With Reduce Motion on in macOS, you can type as soon as Chat opens. Before, you had to click the text field first

## 0.6.3 - 2026-12-24

- The version list has one kind of group instead of two. Small edits in a row, and a merge with the versions that went into it, both take a single row that says which versions are inside, such as "Versions 2–5". The row looks like a small stack of cards; the arrow opens it, and clicking it shows everything the group changed
- Each version shows what you asked for under its name, and a merge shows which versions it brought together. Group names are bold
- After another small edit the group stays one row. A switch above the list of changes goes between the latest version and the whole group
- When you open a group in a long list, all of it scrolls into view
- A change to a table or figure is listed under its number and caption, such as "Table 8 · Sample by opening cohort", and says which cells changed. It used to show the table's LaTeX

## 0.6.2 - 2026-12-24

- Get Started: the first time you open Galley, it checks for Codex and LaTeX and links to the official download page for anything that's missing. You can then try the whole thing on a sample paper, from marking a sentence to reading the edit. It's in the Help menu too
- If macOS doesn't let Galley read your folder, Galley now says so and takes you to the right page in System Settings
- Settings → Codex has a link to install Codex when it's missing, and Galley notices once it's there without a restart
- Sticky notes: click anywhere on the page, with nothing selected, and write what you want there. Codex reads the lines around the note and decides whether to add text, change what's next to it, or answer. You can drag notes, and they stay with their lines when the paper is typeset again. The tool is below the box tool, or ⇧⌘N
- The comment box has a row for the kind of mark and its color. It changes only that comment; the tools at the right edge still set what the next one looks like
- Delete removes the selected comment. Click a mark on the page or a row in the list to select it
- Undo and redo for comments and groups, with two buttons below the colors, or ⌘Z and ⇧⌘Z. While you're typing, ⌘Z still undoes text
- Opening an old comment puts the cursor at the end of its text, not the beginning
- Small edits in a row are collected into one group in the version list, such as "Versions 2–6, 5 edits". Click the group to see everything it changed at once, and comment on it like any version. Open it to look at each edit, go back to one, or branch from it. Updating your source files or naming a version ends the group. You can also split, join, name and delete groups yourself
- After a merge, the versions that went into it fold into a single row that you can click open
- The version list stays readable with dozens of versions, and it opens at the version you're on
- Boxes around tables cover the whole table, header row included, also when the paper sets its tables through its own command. Before, a box could land on a paragraph nearby
- When an edit changes the layout of the whole paper, such as columns or headers and footers, or mostly replaces tables, After shows the newly typeset PDF with the new words highlighted. The list says what changed in the layout

## 0.6.1 - 2026-12-23

- Versions in Recently Deleted are now removed for good after 30 days, and the list shows how many days each one has left. For versions you deleted in 0.6.0, the days count from when you deleted them
- After you delete a version, a message says where it went, with a button to undo
- New type in the app itself; PDF pages look the same as before. Chinese is set closer to the way macOS sets it, lighter in headings and a little tighter. Rewrites in the options panel are in New York and code is in SF Mono, on every Mac. Before, both depended on which fonts you had installed
- Gray and colored text is easier to read in every theme, and Galley now follows Increase Contrast in System Settings
- Settings shows the name of the page you're on, and values you can change look different from ones you can't
- Buttons and rows respond when you press them, text fields show when they're active, and lists have scroll bars
- Accented names in citations show correctly in rewrites, such as Nüesch instead of N¨uesch
- When Galley is in the background, its toolbar dims like other Mac apps. The window is named after the file you have open

## 0.6.0 - 2026-12-23

- Deleting a version now asks first, and deleted versions go to Settings → Recently Deleted, where you can restore them. They stay there until you click Delete All
- Settings is split into General, Appearance, Codex, Paper, Recently Deleted, Storage and Logs
- Themes: Tokyo Night, Catppuccin, Dracula, Nord, Gruvbox, Rosé Pine and Solarized, next to Galley's own colors. Each has a light and a dark version, and dark PDFs take on the theme's colors
- PDF pages can have their own paper color, separate from the theme: cream, yellow, green, blue or gray, in Settings → Appearance. In the dark you get a dark shade of the same color. The PDF itself doesn't change
- The menu on a version shows the shortcut for each item. New ones: ⌥⌘↩ renames the version you're on, ⌥⌘⌫ deletes it
- Versions are still kept in `.galley` inside each paper's folder, but you can now pick another place in Settings → Storage. What you already have moves there. The same page shows how much space each project takes and clears the build cache
- Logs of everything that goes to and from Codex and TeX, in Settings → Logs. They stay on your Mac, for two weeks at most, and leave out sign-in details

## 0.5.12 - 2026-12-23

- Tables kept outside the paper's folder, or whose file names are put together by a macro, now go to Codex like the rest of the paper. Before, it never saw them and tried to change their words with macros instead, which could make the paper too slow to compile. Files in the folder that the paper doesn't use are left out
- A request for the whole of a long paper is split up: Codex reads everything once to settle the wording, then edits several parts at the same time
- Codex changes only the cells that need it, so the numbers in a table aren't typed out again. All changes to one table still show as one
- When there are no comments, the list says what changed in each place instead of repeating your request
- A change to a macro no longer puts a frame around an unrelated part of the page
- Changes show up while Codex is still writing. Each finished table, equation or figure is typeset on its own within seconds, so you can compare it with the old one right away, and the whole paper compiles again in the background as more parts come in. A table that doesn't compile goes back to Codex at once instead of at the end
- The time limit for compiling now follows how long your paper usually takes on your computer. If a compile is stopped, it says so, and Codex gets a chance to fix it
- Stopping a compile also stops the TeX programs it had started
- Papers whose `latexmkrc` sends the PDF to another folder now compile
- Fixed comments disappearing when you sent them. This happened in versions whose compile had been stopped partway, leaving half a PDF. Galley now recognizes those and compiles them again, and a comment that can't be saved stays in the box

## 0.5.11 - 2026-12-23

- While Codex is editing, you can see what it's doing: its current thought, each rewrite as it's being written under its comment, and how long it has been running. If the connection drops, that shows too
- Tables, equations and figures are now shown the way they're typeset. A changed table gets one frame around the whole thing, point at it to see the new version, and the options panel compares before and after as pictures with the changed cells marked. Tables that go through your own macros work too
- Submit works without any comments: write what you want in the overall instructions, such as "translate all tables into English", and Codex goes through the whole paper
- When Chat changes the TeX, or you edit it in another app, you get Before, After and Side by Side for that version as well
- Switching between Before and After is quick even with dozens of changes. The page you're looking at comes first and the rest is prepared in the background
- Rewritten sentences show the printed number or citation instead of the label's name
- Stopping an edit puts the overall instructions back in the box
- Picking another option in a version you have already written back to the folder now makes a new version instead of altering that one

## 0.5.10 - 2026-12-22

- Versions are now kept in a hidden `.galley` folder next to the paper, instead of `.zhupi`. An existing folder is renamed when you open the paper, with your comments and versions in it. Galley 0.5.9 and earlier won't find them after that, so update every Mac that shares the folder
- Galley's own settings and build cache move from `Zhupi` to `Galley` in your Library folder the first time you open this version

## 0.5.9 - 2026-12-22

- Group comments and write one instruction for all of them. Click Group next to Submit, then pick comments from the list or on the page, or take a whole color or kind of mark at once
- Groups can have a name, shown in the list and in the right margin of the page. Set up a group first if you like, then add comments to it as you write them
- Comment numbers now line up in the left margin instead of sitting on the text

## 0.5.8 - 2026-12-22

- Highlight, underline or strike through text, in eight colors, from the new tools at the right edge of the page. Strike something out without a comment and Codex deletes it. There's also a plain selection tool, for copying text without starting a comment
- Comments are numbered from the top of the page down, both in the list and next to the marks, so you can write "same as 3"
- Type @ in a comment or in the overall instructions to point Codex at a skill or a file in your project
- New Skills window, opened from the puzzle piece at the bottom left. See what Codex has, turn skills on or off, and find a few recommended writing skills on GitHub

## 0.5.7 - 2026-12-22

- Press ⌘/ to see every keyboard shortcut
- New shortcuts: ⌘[ and ⌘] step through changes, ⌘R rerolls, ⌥⌘↑ and ⌥⌘↓ switch versions, ⌘S updates your source files, ⇧⌘E exports the PDF, ⌥⌘R shows it in Finder, and ⌘N starts a new chat
- Right-click a file in the sidebar to open it in its default app or show it in Finder
- Switching views with ⌘1 to ⌘4 no longer throws away a comment you were still typing
- Esc closes Settings first, instead of the comment underneath

## 0.5.6 - 2026-12-22

- The interface is now in English by default. To switch to Chinese, go to Settings → Language
- The highlight in Before / After / Side by Side lines up in narrow windows
- Rewrites that are too long for their place no longer stick out of their box

## 0.5.5 - 2026-12-22

- Galley updates itself. New versions download in the background, and you click Update at the bottom left or reopen the app. You can also check from the Galley menu or in Settings
- Quitting with ⌘Q no longer leaves a process running

## 0.5.4 - 2026-12-22

- When you compare versions, the line style of a box shows which version made the change, with a legend on the right

## 0.5.3 - 2026-12-22

- Select several versions and compare them
- Merge versions with Codex, which asks in Chat about anything that contradicts
- Drag panel edges to resize them. Sizes are remembered
