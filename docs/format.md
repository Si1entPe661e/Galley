# The .galley format

`.galley/` sits next to a paper and holds everything Galley knows about it: versions, comments, edits, compiled PDFs. There is no other copy, and people don't all update on the same day. So:

- Galley opens the papers of every release since 0.5.4.
- An older Galley keeps what a newer one added, even if it doesn't know what it is. If it can't, it asks for an update and leaves the file alone.
- Two Macs can work on the same folder without one undoing what the other did.

Read this before you change `Doc` in `src/shared/types.ts`, or any type used in it.

## What's in the folder

| | |
| --- | --- |
| `main-3b1eb1.json` | The record of one PDF: its `Doc`. The name ends in the first six digits of the SHA-256 of the PDF's path. If the PDF's name is longer than 230 characters, only the first 200 are used |
| `objects/` | TeX files, PDFs, SyncTeX, the numbers in a PDF and pictures. Each is named by the SHA-256 of its contents and never changes |
| `backup/main-3b1eb1/` | Earlier copies of the record |
| `.gitignore` | Keeps the folder out of Git. If you edit it, Galley leaves it as you had it |

Up to 0.5.9 the folder was called `.zhupi/`. Galley renames it when a paper is opened, and those releases don't find it after that.

`src/main/store.ts` reads and writes the folder, and `src/main/record.ts` turns a `Doc` into a file and back.

A file is written next to the old one, flushed to the disk and then renamed over it, so a full disk or a pulled cable leaves the old one in place. If the folder is deleted while a paper is open, the next save makes it again, with the PDF and the TeX that are still in the project. Opening a paper doesn't write anything unless something in the record changes. Galley deletes only files it wrote itself. The one exception is a project someone deletes together with its versions: the whole folder then goes to the Trash, as `paper.galley` so that Finder shows it there.

People can keep their versions in another folder. A `.galley` that someone else has worked in stays in the project all the same, or the others would lose sight of it. Records from 0.6.4 and earlier have no names in them, so a folder with nothing newer does move.

## Formats

A record starts with two numbers.

`format` is the newest format that has written to it. It goes up by one in each release that saves something new. Don't use it to decide what a record contains: an older Galley can add comments to a new record without changing the number. Look at whether the field is there. `complete()` in `record.ts` fills in what's missing.

`needs` is the oldest format that can work with the record. A Galley with a lower one says "Update Galley to open" and doesn't touch the file. It goes up only when an older Galley would lose or break something.

| Format | Releases | What came in |
| --- | --- | --- |
| 1 | 0.5.4 to 0.6.4 | 0.5.8: `pen`, `ink`. 0.5.9: `groups`, `asked`. 0.5.12: `inputs`, `pace`, `late`, `proofs`. 0.6.0: `trash`. 0.6.2: `wrote`, `starts`, `round`, `spot`, `undo`, `redo`, and `note` as a `kind` |
| 2 | 0.7.0 | `format`, `needs`, `people`, `author`, `saves`, and `inputs` on the versions and `builds` where `\includeonly` leaves chapters out |
| 3 | 0.7.1 | `stays` and `back` on versions |
| 4 | 0.7.5 | `numbers` on versions and `builds`, `buildError` on `builds`, and an optional `sourcePoint` on annotations made on a turned page or on turned text: the point to look up in SyncTeX, in bp from the top left corner of the page before it was turned. `spacing` in `conflict`: the exact text of the versions that share an option but break lines differently |
| 5 | 0.8.0 | `cites`: what `@` in a comment refers to in another paper. The key is the text after the `@`, such as `Smith.pdf#3`. `note` is a copy of the comment there, and its `image` is copied to `objects/` |

Records in format 1 have neither number, and the releases that write them don't check for one.

## Adding a field

1. Add it to the type as optional, with a comment.
2. Add it to `test/fixtures/records/fields.json`.
3. If this is the first new field since the last release, raise `FORMAT` in `record.ts` and add a row to the table above.
4. If the code can't do without a value, fill it in `complete()`.
5. Decide what happens to it when two Macs have changed the record, in `join.ts`. See [Two Macs](#two-macs).
6. Run `pnpm test record. join.`.

The rules below are what older releases can live with.

**Existing fields stay as they are.** Don't rename, move or remove one, change its type, or give it a new meaning. The `inputs` of a record, for example, lists every TeX file that was opened, also the chapters `\includeonly` leaves out. 0.6.4 and earlier write over a file that isn't on that list without first saving what someone typed there, so the chapters in a PDF are listed in the `inputs` of its version instead. A new value for `status`, `kind`, `pen`, `ink` or `engine` is a change too: 0.6.4 and earlier can show an empty window when they meet one they don't know.

**Unknown fields are kept.** To change something, start from what's there: `{ ...old, name }`. An object rebuilt from the fields you know loses the ones you don't.

**A missing field is normal.** Older releases go on adding comments and versions without it.

**Nothing in a version can be unique.** Choosing another option in a version that has later ones copies it with every field older releases don't know. A signature or a lock would then exist twice.

**No list has to line up with another.** `chosen` is an index into `candidates`, and `candidates` are strings. Older releases add candidates and wouldn't add to a second list.

**An instruction isn't a field.** "Private", "locked" or "deleted" on a comment means nothing to an older release, which shows it and sends it to Codex. Raise `needs`, or keep such things out of the lists it reads.

**Objects are found by their hash.** When versions leave Recently Deleted for the Trash, Galley searches the records for 64-digit hashes and deletes the objects that don't come up. A hash that is shortened, encoded, or kept anywhere but in a plain `.json` file directly in `.galley/` counts as unused. If more than one person has worked on the paper, the TeX of the deleted versions stays: another Mac may have built on it and not have synced yet.

**`sources` is for text.** It maps paths to objects in UTF-8. A byte that isn't UTF-8 is kept as one character, U+EE00 plus the byte, and `disk.ts` turns it back when the file is written. If most of a file is in another encoding, such as Latin-1 or GBK, that goes for every byte above 0x7F. Text Galley adds to such a file has its accents written the TeX way, `{\'e}` for é. Figures would need a field of their own.

**Some places don't last.** `proofs`, `building`, `rolling`, `undo` and `redo` start over when a paper is opened, and `Rect`, `Conflict` and `Trashed` are built again when things change. Don't keep anything there that has to survive. A field that a version and an entry in its `builds` both have, such as `inputs`, has to describe the PDF: 0.6.4 and earlier copy one over the other when someone picks another option. 0.7.0 to 0.7.4 copy only the fields they know, so the object `numbers` points to says which PDF it belongs to. If that PDF was already in the folder, the numbers come from typesetting the TeX again and may be newer than what it prints. Such an object has `rebuilt`, and the page has the last word.

## Versions edited in place

Every submission is saved as a `Version` of its own, also when it stays on the version it was made from. `stays` then says that it belongs with its parent, and `steps.ts` puts the two together for the list. A Galley up to 0.7.0 shows them as separate versions with the same name. TeX changed in another app several times in a row is kept the same way, as long as nobody has worked on it in between.

Such a version is a single line. If two versions with `stays` have the same parent, because two Macs edited at the same time or 0.7.0 copied one, the first belongs to it and the other becomes a version of its own. `settle()` clears its `stays`. It does the same where the parent is the original or is gone.

`back` is the id of the version whose content was restored. That version can be in the same line only, but don't count on finding it.

## When older versions can't open it

Raise `NEEDS` to the new `FORMAT`. Every release after 0.6.4 then asks for an update.

0.6.4 and earlier don't look at `needs`. Keep the file under its name, and put everything they would misread one level down:

```json
{ "format": 3, "needs": 3, "id": "…", "pdfPath": "main.pdf", "versions": null, "state": { … } }
```

All releases from 0.5.4 to 0.6.4 fail on `"versions": null` and leave the file as it is. Under another name it would be missing for them, and they would start a new history.

An old Galley that had the paper open at the time still writes its own record over the new one. So put a copy of the new one in `backup/` too, and if the file is in the old format again when the paper is next opened, join the two.

Follow [Releasing](releasing.md) for a breaking change as well.

## Golden records

`test/fixtures/records/` has records that old releases wrote. The tests open each one, change it and save it, and nothing in it may get lost. When `FORMAT` goes up, add one from the last release before it. Don't change the ones that are there.

## Backups

Galley copies a record before replacing it, the first time after a paper is opened and then once an hour. It keeps the last three copies, one a day for the last seven days the paper was used, the last one from each older format, marked `.f1`, and the last five that came from somewhere else, marked `.other`. Those marked `.only.other` hold something that couldn't be joined and isn't in the record. It keeps the last twenty of them.

If a record can't be read, Galley takes the newest of its own backups that can, or one from somewhere else if there is none, and says so. The damaged file goes to `backup/` too.

To go back by hand, quit Galley and copy a backup over the record.

When someone moves what's in Recently Deleted to the Trash, the backups that mention those versions go as well, except for `.only.other`. Versions that move there after 30 days stay in the backups for as long as those last.

## Two Macs

A folder in iCloud Drive or Dropbox can be open on two Macs. When its window comes to the front, and before it saves, Galley checks whether the record on the disk is still the one it knows. If only the other Mac has changed something, it switches to the new record. If both have, the other copy goes to `backup/`, `join.ts` puts the two together, and only then is anything written.

- Everything is matched by id. What one side added, changed or deleted since the two parted counts for both. Something deleted on one side stays if the other has changed it since, or made a version from it.
- If both changed the same thing, this Mac's stays, and a message says that the other copy is in the backup. `join.ts` never chooses between two texts or mixes them.
- A version's edits only fit the text they were made from. If one side picks another option in a version while the other makes a new one from it, the version keeps the option the new one was made from, whichever Mac saves first. The other choice goes to the backup, with the same message.
- A comment is one thing, and so is a version without its comments, groups and name. Those three are compared by themselves.
- A comment counts as sent while a version made from it is there. If one side sends it and the other rewrites it, both things happened.
- The comment or group someone is typing in isn't replaced. If the other Mac changed it meanwhile, both are kept, as two.
- To know what has changed since the two parted, Galley needs the last record both had. `saves` tells whether that's the case: every run of Galley counts its saves there, so a record lists the ones it has seen, up to a thousand runs. If the last common record isn't known, both sides' things are kept and nothing counts as deleted. `left` on a run says that part of its last save is only in a backup, so that its Mac can say so too.
- Releases up to 0.6.4 don't count and don't join. The last one to save wins there, and Galley puts what this Mac had into `backup/` when it's missing from the record that comes back.
- Codex works on a version on one Mac only. The others have it unfinished, and that doesn't count as a change. Try Again there makes another version.
- When two Macs opened the paper for the first time on their own, their originals have different ids. If the TeX is the same, or the PDF where there is no TeX, they are treated as one. If not, the longer record is used, with a message.
- The copies a sync service makes, such as `main-3b1eb1 2.json`, are joined when the paper is opened and when the window comes to the front. If another Mac went on with the record under the PDF's former name, that one is joined when the paper is opened.
- If a newer Galley has raised `needs` while the paper was open here, what this Mac adds goes into such a copy next to the record. It's joined after the update.
- References to other papers from both sides are kept. If both use the same text for different comments, this Mac's stays, with the same message.

State that can be worked out again, such as `undo` or `proofs`, is left out of the comparison. It's listed in `DERIVED`.

`current`, `seen` and `root` say where one person is, not what the paper is. Each Mac keeps its own. A record made for several people should have them somewhere else.

## Who did what

`people` maps an id to a name. `author` on a version, comment, edit or group is one of those ids. An edit belongs to whoever asked for it, not to Codex.

The id is random and belongs to one copy of the app. It's `me` in `settings.json`, next to `name`. Someone with two Macs has an id on each, so two ids can share a name. Changing the name keeps the id, so everything that person has done follows, in open papers right away and in others the next time they open them.

Where there's no `author`, it isn't known, as in everything up to 0.6.4. Leave it empty.

In a merge, an edit keeps its `author` if only one person changed that place, and stays without one if that person isn't known. If several people changed it, or Codex wrote something new, it gets the `author` of the merge.

The circles that show who did what are worked out from `people` and `author` while drawing, in `src/shared/people.ts`. Don't save them. `ink` is something else: the color someone picked for a comment.
