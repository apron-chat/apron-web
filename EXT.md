# apron-web Extensions

| Protocol Version | 10         |
|------------------|------------|
| Last Updated     | 2026-12-06 |

apron-web is a web client for the
[Apron Chat Protocol](https://github.com/shazow/apron/blob/main/PROTOCOL.md).
It works with any server that implements the
[core](https://github.com/shazow/apron/blob/main/PROTOCOL.md#3-core). This
document lists the extensions that apron-web also understands, and what it
does with each one. [EXTENSIONS.md](https://github.com/shazow/apron/blob/main/EXTENSIONS.md) defines them on the wire: what a
server sends, and what any client does with it. This document keeps only
what apron-web does beyond that, and defines the one convention that
EXTENSIONS.md doesn't have yet: [connection status](#5-connection-status).

---

## 1. Capabilities

apron-web uses a capability
([§4](https://github.com/shazow/apron/blob/main/PROTOCOL.md#4-capabilities))
only while the latest `server` frame advertises it. Without it, apron-web uses
the fallback of that capability:

| capability     | apron-web with it                                                                               | without it                         |
|----------------|-------------------------------------------------------------------------------------------------|------------------------------------|
| `command`      | sends composer text that starts with `/` as `command`, and sends `/nick`, `/join`, `/leave`, `/topic`, `/kick`, and `/invite` as their requests | posts every text as a message      |
| `rooms`        | lists, joins, leaves, creates, and edits rooms and threads                                      | shows the rooms that messages name |
| `history`      | recovers each room, and loads older pages on demand                                             | shows what arrives live            |
| `edit`         | edits, moves, and deletes messages                                                              | no edit, move, or delete controls  |
| `status`       | sets a status, reports idle connections, and sets mutes                                         | no presence                        |
| `activity`     | sends and shows typing and read cursors                                                         | no typing or read indicators       |
| `reactions`    | sets and shows reactions                                                                        | no reaction controls               |
| `embed:upload` | attaches files, and sets an avatar with `/avatar` when `command` is also advertised             | no attachments                     |
| `ext:settings` | follows the server's settings ([§3](#3-extsettings))                                            | keeps read cursors on the server; states no limit of private rooms |
| `ext:limits`   | holds back the requests that a refused request's category of limit covers ([§4](#4-extlimits)) | holds back by method ([§2](#2-the-boundary)) |
| `ext:media`    | loads embed media from the server's media origins, and fits files to its limits ([§6](#6-extmedia)) | loads embed media from the server's origin; refuses no file |
| `ext:permissions` | offers writing, adding members, and moving others' messages as `you` allows ([§7](#7-extpermissions)) | writes; offers adding members in any room, as PROTOCOL.md allows; moves your own messages only |
| `ext:bio`      | shows bios on profile cards, and edits your own ([§8](#8-extbio)); also with `ext`              | no bios                            |
| `ext:emoji`    | shows the server's custom emoji in reactions and text, and offers them to pick ([§9](#9-extemoji)) | shows keys as text, and in reactions as a placeholder |
| `ext:archive`  | says whose archive it reads, and when it was written ([§10](#10-extarchive))                    | says only that you read            |
| `ext:editors`  | asks whether those a message with a checklist mentions may edit its text, lets you edit a message that shares its text with you, and shows who edited it ([§11](#11-exteditors)) | edits only your own messages |
| `ext:command_list` | offers the server's commands, with its own, as a command is typed ([§13](#13-extcommand_list)); with `command` | offers no commands as they are typed |
| `ext:remote`   | shows another server's users as "Name (host)", and which servers a room is shared with, or the one it is hosted by ([§14](#14-extremote)) | shows them as local users |
| `ext:auth_external` | offers each way the server's external sign-in goes as its own choice, by the server's label, and starts its page at the one chosen ([§15](#15-extauth_external)) | offers external sign-in as one choice |

Some features have no capability:

- apron-web renders `terminal` and `append` embeds (live text) that it receives. It creates `append` embeds
  for one thing, its own `/live` command (with `embed:append`), which types the next message live from the
  composer and finishes it on Send. It never creates `terminal` embeds; a server's `/embed-terminal` and
  `/embed-append` commands do, for a client that types them.
- `server.push` enables Web Push, for accounts that are not guests.
- `server.auth` enables passkeys, and email and external sign-in.
- `server.title`, `description` and `avatar`
  ([§3.1](https://github.com/shazow/apron/blob/main/PROTOCOL.md#31-server-frame))
  show the server on the connect screen and under Recent, always with its
  address, and its title and avatar in the sidebar, over its host.
- After a failed WebSocket handshake, apron-web asks the server why over HTTP
  ([§5](#5-connection-status)).
- apron-web renders the Markdown extensions in [§12](#12-markdown), among
  them spoilers (`||text||`).
- apron-web writes no `ext` of its own, except `ext.bio` ([§8](#8-extbio)) and
  `ext.editors` ([§11](#11-exteditors)).
- apron-web shows a text reaction, `[text]`
  ([`ext:text_reactions`](https://github.com/shazow/apron/blob/main/extensions/ext_text_reactions.md)),
  as its text without the brackets, and any other key that is plain text as
  written, rather than as a placeholder
  ([§4.7](https://github.com/shazow/apron/blob/main/PROTOCOL.md#47-reactions)).
  The text is on one line, cut at 16 characters' width. A `:name:` key that
  the server's catalog doesn't have is still a placeholder ([§9](#9-extemoji)).
- apron-web shows the reactions that a message suggests, `ext:suggest_reactions`
  ([§16](#16-extsuggest_reactions)), on any server, and writes none.
- apron-web sends one request outside PROTOCOL.md, `ext:command_list`
  ([§13](#13-extcommand_list)), and only to a server that lists it.

## 2. The boundary

- apron-web uses a feature outside PROTOCOL.md only through an extension that
  EXTENSIONS.md or this document defines. Its name starts with `ext:`
  ([§4](https://github.com/shazow/apron/blob/main/PROTOCOL.md#4-capabilities)).
- apron-web uses an extension only while the latest `server` frame lists that
  name in `capabilities`. An extension that only keeps data in a user's `ext`,
  such as `ext:bio`, also works with capability `ext`, which keeps any key
  ([§4.13](https://github.com/shazow/apron/blob/main/PROTOCOL.md#413-ext)).
- apron-web reads the data of an extension only from `ext.<name>`, without the
  `ext:` prefix, on the object that the extension defines
  ([§4.13](https://github.com/shazow/apron/blob/main/PROTOCOL.md#413-ext)).
- apron-web ignores a field of an extension whose value has the wrong type,
  and uses its default.
- Without the extension, apron-web behaves as PROTOCOL.md specifies.
- apron-web identifies errors by `code` only. It shows `message` as text, and
  never parses it
  ([§1.1](https://github.com/shazow/apron/blob/main/PROTOCOL.md#11-envelope-and-replies)).
- apron-web reads the HTTP status of a refused upload write
  ([§4.8.3](https://github.com/shazow/apron/blob/main/PROTOCOL.md#483-writes))
  by its standard meaning only: 413 as a file too large, and 415 as a type that
  the server does not take. Any other status is a refusal.
- apron-web ignores unknown keys
  ([§1](https://github.com/shazow/apron/blob/main/PROTOCOL.md#1-transport--framing)),
  such as keys of an error's `data` other than `retry_after` and, with
  `ext:limits`, `ext`.
- After `retry_after` on a `history` or `message` request, apron-web holds
  back requests of that method until the delay ends. It holds back no other
  method, unless `ext:limits` gives a category ([§4](#4-extlimits)).

---

## 3. `ext:settings`

Defined in [ext_settings.md](https://github.com/shazow/apron/blob/main/extensions/ext_settings.md):
`server.ext.settings`, `{read_cursors?, read_receipts?, private_rooms?}`.

### 3.1 apron-web

- With `read_cursors: false`, apron-web keeps read cursors in the browser
  only, and sends no `read_message_id`. It still sends `typing`.
- With `read_receipts: "private"`, apron-web shows in a private room how far
  each other member has read. Preferences offers Read Receipts, on by default:
  turned off, the device neither sends the user's read cursor in private rooms
  nor shows the others'. Without it, apron-web shows no receipts.
- It ignores a `private_rooms` that is not a non-negative integer.
- It counts the private rooms that the user joined, without the threads of
  private rooms. When it starts a private room, it shows "N of M", and at the
  limit it offers the user's private rooms to leave, the quietest first, in
  place of starting another. The server's refusal over the limit shows as
  the error.

---

## 4. `ext:limits`

Defined in [ext_limits.md](https://github.com/shazow/apron/blob/main/extensions/ext_limits.md):
a category of limit, `data.ext.limits`, on `retry_after` errors.

### 4.1 apron-web

- During a `write` or `upload` wait, apron-web refuses each request that the
  wait holds back without sending it. The error carries the server's `message`
  and the time left.
- After `write`, a notice above the composer says that sending is paused, and
  Send counts down. Meanwhile the composer sends no commands either. A held
  reaction, join, or leave shows the server's `message` and the time left.
- After `upload`, a notice above the composer says that uploads are paused.
  Send counts down only while files are attached. Text, and edits that keep
  their files, still go.
- After `read`, without a category, or with a category that apron-web does not
  use for the request, apron-web holds back by method
  ([§2](#2-the-boundary)).

---

## 5. Connection status

A browser hides why a WebSocket handshake failed. A server that refuses
connections, such as one at capacity, can say why over plain HTTP, and when to
try again.

This happens before any `server` frame, so no capability gates it. After a
handshake that fails, the client asks:

```http
GET /ws?apron_connection_status=1 HTTP/1.1
Host: chat.example
Origin: https://web.example
```

A server that refuses connections answers:

```http
HTTP/1.1 503 Service Unavailable
Apron-Connection-Status: 1
Content-Type: application/json
Retry-After: 3600
Access-Control-Allow-Origin: *
Access-Control-Expose-Headers: Apron-Connection-Status, Retry-After

{"error": "Daily capacity reached"}
```

- The request is a `GET` of the WebSocket URL over HTTP (`https:` for `wss:`,
  `http:` for `ws:`), with the query parameter `apron_connection_status=1` and
  no credentials.
- The reply has status 403, 429, or 503, the header
  `Apron-Connection-Status: 1`, and a JSON body `{"error": string}`. `error`
  says why, for people.
- The reply MAY carry `Retry-After`, in seconds or as an HTTP date.
- The server MUST allow the client's origin, and list
  `Apron-Connection-Status` and `Retry-After` in
  `Access-Control-Expose-Headers`, so that a browser lets the client read them.
- Clients MUST ignore a reply without `Apron-Connection-Status: 1`, such as a
  page from a host or a proxy in front of the server.
- A server that accepts connections, or that does not implement this, answers
  the request as any other. Clients then reconnect as before.

### 5.1 apron-web

- apron-web asks after each handshake that fails, and waits at most 4 seconds
  for the reply before it reconnects.
- It shows `error`, cut to 300 characters, as the connection error.
- Until `Retry-After` passes, up to a day, it holds back reconnects, manual
  retries included.
- The connect screen asks too when a server's handshake fails, and shows
  `error` there.
- Where the browser blocks the reply (no CORS headers), apron-web asks again in
  `no-cors` mode. An answer there, which it can't read, means something answers
  at the address but the handshake failed: most often, the server doesn't allow
  apron-web's origin, though a proxy, a redirect or a wrong path look the same.
  apron-web then suggests checking the allowed origins, naming its host, for an
  address with a path, on a server it has neither connected to since the page
  opened nor kept a session for. A server that refuses an origin should still
  answer this request as above, so that clients can say why for certain.

---

## 6. `ext:media`

Defined in [ext_media.md](https://github.com/shazow/apron/blob/main/extensions/ext_media.md):
`server.ext.media`, the server's media origins and its file limits.

### 6.1 apron-web

- apron-web loads `og` media from `origins`, besides the server's own origin.
  Live text loads from the server's own origin only
  ([§4.8.3](https://github.com/shazow/apron/blob/main/PROTOCOL.md#483-writes)).
- apron-web re-encodes every photo, which drops its metadata, as WebP, or as
  JPEG where the browser cannot encode WebP. It scales an image to the smaller
  of 2048 pixels and `max_side`, and steps the quality down to fit
  `max_bytes`. It crops an avatar to a square of 512 pixels, or 256 when 512
  does not fit, no larger than `max_side`.
- apron-web sends an animated image (GIF, APNG, or animated WebP) without
  re-encoding it, but drops its EXIF, XMP and text metadata from the file.
- apron-web fits the file of a `/emoji add` command to `emoji`, and other
  attachments to `upload`. Without `emoji`, it fits that file to `upload`.
- Without a category, or for a type without `max_bytes`, apron-web aims for
  its own preference: 5 MB for attachments, and 256 KB for avatars.
- Without a category, apron-web refuses no file for its type or size. The
  server's 413 or 415 decides.
- With a category, apron-web re-encodes only as a type that the category
  takes, within the limits of that type. A file that it does not re-encode
  (an animated image, audio, video, or another file) it refuses before the
  upload when its type matches no pattern, or when the file is over its
  `max_bytes`. The error names the limit, such as "this server takes audio up
  to 10 MB".
- With `upload`, the file picker offers the patterns of `upload`, unless one
  of them is `*/*`.
- With `upload`, apron-web offers voice clips only when it takes `audio/webm`,
  `audio/ogg`, or `audio/mp4`, in that order, and the browser records that
  type. It records the clip as that type, and stops it at 95% of `max_bytes`.

---

## 7. `ext:permissions`

Defined in [ext_permissions.md](https://github.com/shazow/apron/blob/main/extensions/ext_permissions.md):
`you.ext.permissions`, an object `{write?, add_members?, move_any?}`.

### 7.1 apron-web

- apron-web reads permissions only from `you`, and only while the server
  advertises `ext:permissions`. A key that is absent or not a boolean takes
  its default: `write` on, the others off. So does every key when
  `permissions` isn't an object, such as an older server's list of names.
- Without the extension, apron-web offers what PROTOCOL.md allows: it
  writes, offers adding members in any room (§4.2.2), and offers to move
  only your own messages. The server decides: a `denied` add shows its
  reason where it was asked, and an `unsupported` one stops the offer.
- With `write: false`, apron-web only reads: it replaces the composer with a
  note, and offers no reactions, edits, moves, deletions, joins, leaves, room
  or thread changes, or member changes. A room picked under Other Rooms reads
  through its history, as it does for anyone, but its header offers no Join. For a guest, the note offers to
  sign in; reading an archive (`ext:archive`), it says whose archive it is
  instead ([ARCHIVE.md §4](ARCHIVE.md#4-serving)).
- With `add_members`, the member list's + and a profile card's Add to room
  are offered in any room. With `add_members: false` or absent, they are
  offered only in a private room that the user is a member of.
- When apron-web moves messages into a thread, it adds their authors where it
  offers adding members: with `add_members`, without the extension, or when
  the thread is in a private room.
- apron-web offers to move the messages of other users only with `move_any`.
  Without it, it offers to move only your own messages.
- apron-web shows roles as badges only. They grant nothing.

---

## 8. `ext:bio`

Defined in [ext_bio.md](https://github.com/shazow/apron/blob/main/extensions/ext_bio.md):
`ext.bio` on user objects, set with `me`.

### 8.1 apron-web

- The profile card shows the bio under the name, after the warning about a
  shared name. It keeps the line breaks, and isolates the bio's direction from
  the text around it.
- It links bare `http:` and `https:` URLs, as in a plain message. Each link
  opens in a new tab, without a referrer. Mentions and Apron links stay text.
- The profile editor has a Bio field while you are signed in. It counts
  characters, and Save waits while the bio is over 250.
- Save sends a changed bio first, then the handle. When the server refuses the
  bio, the editor says why and stays open, and the handle is not sent.

---

## 9. `ext:emoji`

Defined in [ext_emoji.md](https://github.com/shazow/apron/blob/main/extensions/ext_emoji.md):
`server.ext.emoji.catalog_url`, a catalog of custom emoji keyed by `:name:`.

### 9.1 apron-web

- apron-web fetches the catalog the first time it needs it: when the emoji
  picker or the composer's `:shortcode` list opens, or when it shows a key in
  a reaction or in text. It fetches without credentials or a referrer, and
  keeps each catalog for as long as the page, by its `catalog_url`. A fetch
  that fails isn't tried again until the server sends another `catalog_url`.
- Until the catalog arrives, apron-web shows keys as without the extension,
  and then shows them again with their images.
- It shows a key in `body.text`, and in a room's or thread's description,
  the welcome, and the server's description, as its image, at the height of
  the line. Keys in code stay text.
- A reaction chip with a key shows its image, with its `alt` (or the key) in
  the tooltip. A key that the catalog doesn't have, or any key without the
  extension, shows as a dashed placeholder with the key in the tooltip.
  Tapping either toggles the user's reaction with that key.
- The full emoji picker lists the catalog's emoji, without `hidden` ones,
  each in its `category`, after the standard emoji. Its search finds them by
  key, `alt` and tags. Picking one reacts with its key, or inserts the key at
  the composer's caret.
- The composer's `:shortcode` list offers matching custom emoji first.
- Where the user prefers reduced motion, apron-web shows `static_url` in
  place of `url`.

---

## 10. `ext:archive`

An apron-web extension: a server that serves an archive, read-only, says so,
and whose archive it is.
[ARCHIVE.md §4.1](ARCHIVE.md#41-extarchive) defines it.

### 10.1 apron-web

- apron-web says in place of the composer which server the archive is from,
  and when it was written.

---

## 11. `ext:editors`

A message's sender shares the editing of its text with the users that it
mentions.
[ext_editors.md](https://github.com/shazow/apron/blob/main/extensions/ext_editors.md)
defines it.

### 11.1 apron-web

- When you send a message that mentions someone and holds a task list, apron-web
  asks first whether they may edit it. "Let them edit" sends
  `ext.editors {"body.text": "mentioned"}`; "Only I can edit" sends none.
- apron-web asks only for a message, not a command, and after the ask to add
  who it mentions to the room.
- On someone else's message that shares its text with you, apron-web offers
  Edit for the text only, and enables its task list checkboxes. It offers no
  delete, reply removal, or embed changes.
- apron-web marks a message with `edited_by` with an amber dot at the end of
  its last line, which opens to "edited by" and the user's name.

---

## 12. Markdown

A `markdown` body is CommonMark, and clients MAY render common extensions
([§3.5.2](https://github.com/shazow/apron/blob/main/PROTOCOL.md#352-rendering)).
These are the ones apron-web renders, and writes from its composer, so that
other clients can render the same set. A client without one of them still
shows its syntax as text, so the message stays readable.
[`ext:markdown`](https://github.com/shazow/apron/blob/main/extensions/ext_markdown.md)
defines this set, so that clients that implement it render and write it alike.

| Syntax                         | apron-web renders                                 | As defined by                                                                                      |
|--------------------------------|---------------------------------------------------|----------------------------------------------------------------------------------------------------|
| a line break                   | a line break, not a space                         | §3.5.2 (soft breaks as hard breaks)                                                                |
| `\| a \| b \|` and `\|---\|---\|` | a table, each column aligned as its `:` say     | [GFM tables](https://github.github.com/gfm/#tables-extension-)                                     |
| `~~text~~` (two tildes)        | struck-through text                               | [GFM strikethrough](https://github.github.com/gfm/#strikethrough-extension-)                       |
| `- [ ] task`, `- [x] done`     | a checklist ([§12.2](#122-task-lists))            | [GFM task list items](https://github.github.com/gfm/#task-list-items-extension-)                   |
| `\|\|text\|\|`                 | a spoiler ([§12.1](#121-spoilers))                | [`ext:markdown`](https://github.com/shazow/apron/blob/main/extensions/ext_markdown.md#syntax) |
| `http(s)://…`, `apron:?…`      | a link, without `<` `>` around it                 | a bare URL runs to the next space, `<`, `>` or `"`, without `.,:;!?'*_~` or an unopened `)` at its end |
| ```` ```lang ````              | code, highlighted as `lang` where apron-web knows it | the fence's info string (CommonMark)                                                               |

Mentions (`@user_id`, `#room_id`,
[Appendix A.3](https://github.com/shazow/apron/blob/main/PROTOCOL.md#a3-prefixes-in-text))
and custom emoji keys ([§9](#9-extemoji)) aren't Markdown: apron-web shows
them in messages and descriptions, outside code and links.

apron-web renders no other extension: no raw HTML (it shows as text), no
footnotes, definition lists, `==highlight==`, math, or typographic quotes.

### 12.1 Spoilers

- `||text||` hides `text` until the reader shows it. Its `||` pair as
  markdown-it's `~~` do, with `|` for `~`: a run of bars opens or closes by
  CommonMark's flanking rules, splits into pairs (an odd run leaves one `|` as
  text), and pairs with the nearest run that can close it. Spoilers nest with
  emphasis and with each other, and `a || b`, with space on both sides, is no
  spoiler. A spoiler is inline, so
  it ends with its paragraph. In a table cell its bars are escaped
  (`\|\|text\|\|`), as any `|` in a cell is.
- Where a client shows text without rendering it (a notification, a reply's
  quote, a card), it SHOULD show a spoiler as a placeholder of the same
  length whatever it hides. apron-web shows `▒▒▒▒▒`.
- A spoiler hides text from view, not from other clients: one without this
  extension shows `||text||` as written.

### 12.2 Task lists

- A list item whose text starts with `[ ]`, `[x]` or `[X]` and a space shows
  a checkbox in its place. One with nothing after its marker stays text.
- Where the viewer may edit the message (`edit`, and [§11](#11-exteditors)),
  checking a box edits the message's text: it rewrites that one marker.

---

## 13. `ext:command_list`

Defined in [ext_command_list.md](https://github.com/shazow/apron/blob/main/extensions/ext_command_list.md):
the `ext:command_list` request, which returns the commands that the user can
use, as `/help` lists them.

### 13.1 apron-web

- apron-web sends `ext:command_list` only while the server advertises it and
  `command`. Without both, it offers no commands as they are typed. It still
  sends a command that isn't listed, as without the extension.
- It asks when the user first starts a command on the page (a `/` at the start
  of the composer, or the command reference), and again after a day;
  whenever the user sends `/help`; and on connecting, signed in to an
  account, only while it keeps no list for it, at most once a day. A guest's list is asked for as its first command
  starts. A refused or lost request is asked again, as a command starts, a
  minute later.
- It keeps a list for the `user_id` it was listed for, by server and
  `user_id`. An account's is kept on the device too, for the ten accounts asked
  latest and in at most 150,000 characters, so the next visit offers it at
  once, while the first command started there asks for it anew. A guest's,
  whose `user_id` lasts one connection, is kept for that connection only.
- A `/` at the start of the composer lists the commands: the first word of
  each name once. Once that word and a space are typed, it lists every command
  they start, the command they name and each of its forms, and the next word
  typed narrows them. Each row shows `/name`, `hint` as written, the words of
  its forms, `description`, and its Required label. Picking one puts in
  `/name ` and nothing else. The last row, Browse all commands, opens the
  command reference, and leaves the draft as it is; Enter takes it only once
  the arrow keys went to it, so Enter on a command that no row names sends
  it.
- Once the words typed name a command (the longest name all of whose words
  start the draft, exactly), and its arguments are being typed, the card shows
  that command's entry alone, as the reference does, and keeps it shown as they
  are typed. It only informs: Tab and the arrows stay the field's, and Enter
  sends. It goes when the draft is no command, names none, or is sent, and
  Escape puts it, or the list, away while the same name is typed.
- `/help` alone, once the server's list is known (kept, or listed), opens the
  command reference rather than going to the server, and asks for the list
  anew; if that ask fails, the reference says it may be out of date. Opened
  where no list was had at all (Browse all commands, after the ask failed), it
  says the server's commands couldn't be loaded, over apron-web's own. Any
  other `/help`, such as `/help kick`, always goes to the server, as does
  `/help` alone before a list is known and without the extension.
- The command reference is a document of every command, read only, as the
  keyboard shortcuts are: a heading per `group`, widest first: Everyone
  (`all`), Guests (`guest`), Members (`member`), Room owners (`room`), Roles
  (`role`) and Admins (`admin`), each in the server's order; then the server's
  commands without a `group` that it knows (Other, or Server when none has
  one); then its own (Built into the client). Empty groups have no heading.
  Each command is its `/name` and `hint` as code, then `description`, then, where it has
  `requires`, a label naming each field: "Required: reply" for `reply_to`,
  "mention" for `body.mentions`, "attachment" for `body.embeds`, several
  together ("Required: reply, attachment"). Fields only in `uses` get none.
  Each form, such as `/emoji add`, is an entry of its own, in the server's
  order. Pressing a command's code closes it and puts `/name ` in the
  composer, in place of the command text there, as picking one from the `/`
  list does.
- It adds its own commands, which it handles itself (`/nick`, and with `rooms`,
  `/join`, `/leave`, `/topic`, and while the server takes member changes,
  `/kick` and `/invite`; `/live` with `embed:append`), by their names exactly.
  Where the server lists a command whose words all lead the draft (`kick`, or a
  form such as `topic clear`), the server's takes its place: apron-web sends
  the draft to the server as a `command`, and the list and the card show the
  server's. Where the server lists one by the same name exactly (`kick`), the
  reference lists apron-web's own crossed out, "Replaced by the server's
  /kick"; a form (`topic clear`) crosses nothing out, and `/topic` with any
  other words stays apron-web's. Once the server stops listing it, apron-web's
  own works again.
- A command that uses `room_id` shows "In this room", apart from its Required
  label, which never names `room_id`: apron-web sends every command with the
  `room_id` of the room it's typed in. Where there is none to name (a server
  without `rooms`, until a message there gives its one room's ID), it doesn't
  offer a command that requires `room_id`, and the reference says "Needs a
  room" in place of its button.
- It offers a command that requires `reply_to` only while the user replies.
  Every other command it offers whatever its `requires`, since mentions and
  files can come after the name. While the user replies, commands that use
  `reply_to` come first, and while files are attached, those that use
  `body.embeds`.
- Names are case-sensitive, the server's and apron-web's own alike (as
  without the extension): the words typed before the caret match a name's
  exactly, and the word at the caret suggests the names it starts, exactly too
  (`/Ki` suggests no `/kick`, and says no command matches).
- It ignores an entry without a `name`, with a name listed before, or one that
  starts with `/`, and a field of `uses` or `requires`, or a `group`, that it
  doesn't know. A field of the wrong type takes its default, and a field in
  `requires` counts in `uses` too. It keeps at most 500 commands, names of up
  to 100 characters, and descriptions and hints cut to 500, without bidi
  controls, and with control characters as spaces.

---

## 14. `ext:remote`

Trusted federation: a server shows the users of another server, a remote
server, as its own, and a link, an account bound to that server, writes for
them. The remote server can be another Apron server, or a network that the
server bridges, such as IRC. A room lives on one server, which hosts it;
another shows it as a mirror room. A draft, defined in the recipe
[Trusted federation](https://github.com/shazow/apron/blob/main/recipes/trusted_federation.md#draft-extension-extremote):
`ext.remote` `{server?, via?, user_id?, room_id?, message_id?, at?, links?}`
on user objects, messages, and room records. `server` is where a user, or an
original, is from; `via` is the link that wrote it here.

### 14.1 apron-web

- apron-web reads where a user is from only from `ext.remote` on their user
  object (the kept one, else the recorded one), never from the `user_id`. It
  shows the host of `remote.server`, an Apron server's address or a network's
  URI, with its port unless it is the scheme's own (`ircs://irc.libera.chat:6697`
  shows as "irc.libera.chat"). It shows nothing of `via`: a user relayed
  through another server shows as from their own.
- A remote user (`remote` with `user_id`) shows as their name, which the
  server keeps as the remote server has it, and the host in parentheses, "Sam
  (chat.example)": beside the name on their messages and in the quote of a
  reply to them, in the member list, on their profile card, in reactions, in
  mentions and the mention chips of the composer, in who joined and left, in
  who is typing, and in notifications.
- apron-web compares names as they show, with the host, to decide where a
  name needs its `@user_id` (§3.3): a remote Sam and this server's Sam need
  none, and anyone here named "Sam (chat.example)" shows theirs, as the
  remote Sam does then.
- Servers never change `body.text`, so apron-web reads a remote user's text
  relative to its origin, as the recipe's
  [Reading text](https://github.com/shazow/apron/blob/main/recipes/trusted_federation.md#reading-text)
  says. The origin is the `remote.server` of the author's user object, and
  the origin host is that address's host and port as a `user_id` uses them:
  the host lowercased and the port as written, even the scheme's own, which
  the host shown beside a name leaves out. A local author's text reads as
  without the extension. In a remote author's text:
  - `@x`, where `x` has no `@`, refers to `x@<origin host>`;
  - `@y@h` refers to this server's `y` when `mentions` lists `y` but not
    `y@h`, and to `y@h` otherwise. apron-web reads this from `mentions`
    alone: neither the `server` frame nor `remote` carries the server's own
    address, and the address it connected to can differ from the one other
    servers use;
  - only a user `mentions` lists is a mention, a chip with their name; a
    token that refers to no one there shows as written;
  - `@&role` and `#room` are the origin's roles and rooms, and show as
    written;
  - an Apron link without `server` is to the origin: its chip is another
    server's, and the link opens with the origin's address as `server`.

  The same goes for a reply's quote of the message, in the timeline and in the
  composer.
- A remote user's avatar carries a globe in place of their status dot
  ("From chat.example"), in the member list, on their profile card, in
  reactions, and on a private room's face: their status isn't shared between
  servers. Message headers and profile cards keep the host as text.
- A room or thread shows how it is shared only from its own record's
  `ext.remote`, never from its members:
  - one hosted here that links share out (`links` without `server`):
    "Shared host · with b.example, irc.libera.chat", the hosts of its `links`;
  - a mirror room (`server`): "Shared remote · hosted by chat.example", the
    host of its `server`;
  - a mirror room shared on (both): "Shared remote · hosted by chat.example,
    also with irc.libera.chat".

  This shows where the room's description goes, before it, and in the rooms
  list, Other Rooms and other threads included, as a globe after its name (and
  lock), labelled with those words: outlined for a room hosted here, shaded
  for one hosted elsewhere. A thread's header shows it after its
  count of replies ("2 replies · Shared remote · hosted by chat.example"). A
  thread whose record carries none, such as a private thread of a shared
  room, shows none, whatever its room's does.
- The member list lists remote users under Remote, after Online and Offline,
  neither online nor offline: whoever this client saw write in the room last
  first, with when ("5m ago"), then by name. It leaves out links (`remote`
  with `server` and no `user_id`), and doesn't count them: the room's header
  says which servers it is shared with.
- Sending in a mirror room goes through the server that hosts it, and can
  take a round trip: "Sending…" shows until its result, up to the client's
  request timeout (20 seconds), and a refusal gives the draft back with the
  server's words. A `retry_after` from the host is handled as any other
  ([§2](#2-the-boundary)): the composer waits it out, counting down, and
  keeps the draft.
- apron-web doesn't yet show `at` (the original's time), nor offer links to
  the original room or message (`room_id`, `message_id`).

## 15. `ext:auth_external`

Defined in [ext_auth_external.md](https://github.com/shazow/apron/blob/main/extensions/ext_auth_external.md):
`server.ext.auth_external.options`, the ways a server's `external` sign-in
goes (such as a passkey, an Ethereum account or a Bluesky account), and
`prefer`, which names one in a sign-in's begin.

### 15.1 apron-web

- apron-web reads the options only while the server advertises
  `ext:auth_external` and lists two or more, and keeps the first 16 it can
  use. It keeps an option whose `id` is
  a string of 1 to 64 bytes, the first of a repeated `id`, and whose `label`
  is left with text once it is made plain text on one line and cut as a
  scheme's label is ([§3.2](https://github.com/shazow/apron/blob/main/PROTOCOL.md#32-authentication)).
  With fewer than two left, `external` is one choice, as without the
  extension.
- On the sign-in form, each option is a choice of its own, by its label, in
  the server's order, in place of `external`. An option whose label is
  already another choice's name, case aside, is left out, since two choices
  of one name can't be told apart: a server's "Passkey" beside the form's
  own passkey sign-in. Where the browser can't use passkeys, the form has no
  passkey choice, so the server's shows.
- Choosing one begins the sign-in with `prefer` set to its `id`. A sign-in remembered as `external` starts at the first option.
- Preferences → Profile → Sign-in offers the same choices to add to the
  signed-in account (§4.12.4), as one button each: choosing one begins the
  addition with `prefer` set to its `id`.

---

## 16. `ext:suggest_reactions`

A message's sender suggests reactions to it, which clients offer as reactions
that nobody has made yet.
[ext_suggest_reactions.md](https://github.com/shazow/apron/blob/main/extensions/ext_suggest_reactions.md)
defines it. It has no capability: apron-web reads it on any server.

### 16.1 apron-web

- apron-web shows the suggestions only where you can react, and only when the
  scope covers you: `"all"`, or `"mentioned"` with you in `body.mentions`. A
  scope it doesn't know shows none.
- A suggestion nobody has reacted with is a chip at 0, faded, without an
  outline or background until hovered. Clicking it reacts with it, as any chip
  does.
- The suggested chips come first, in the sender's order, real or not, so they
  don't move when someone answers. The message's other reactions follow.
- A label shows in the chip's tooltip and accessible name, and at the top of
  the list of who reacted, which a long press or right-click opens, also at 0.
- apron-web shows at most 12 suggestions, and a label of at most 120
  characters, on one line, without bidi overrides.
