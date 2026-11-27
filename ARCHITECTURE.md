# my En

GitHub Pages serves the root of main under /my-en/. There is no build step.
Serve the repository over localhost for development. ES modules, fetch and the
service worker require an HTTP origin. Open the live app again to load a release.

| File | Responsibility |
| --- | --- |
| index.html, styles.css | Persian RTL shell, layout and component styles |
| js/app.js | Study flows, Markdown import, JSON backup, local cache, mergeStates |
| data/words.json | Public base vocabulary. Keep stable IDs and normalized English headwords. |
| data/grammar.json | Grammar modules and static IELTS questions. Dynamic questions use the selected words. |
| js/firebase-config.js | Public Firebase web client configuration |
| js/sync.js | Google sign-in, per-account document listener, debounced transactional merge |
| firestore.rules | Deployed owner-only rules. Publish changes in the Firebase console. |
| manifest.json, icons/, sw.js | Install metadata, artwork, network-first offline shell |

## Data and compatibility

State contains words, grammarProgress, testHistory and meta. Words retain deck,
lesson, translations, examples, collocations, SRS stage, status, due date and
last review. Each legacy review count becomes a baseline. New review increments
use per-session counters merged by maximum for each session, so concurrent
reviews on two devices add up. Grammar uses its last review time. Test IDs
deduplicate history. Settings use a modification time.

Guest data uses the original localStorage key and imports older keys. On login,
guest progress moves into the UID-specific cache. Logout returns to the guest
cache. Study actions save locally immediately. After 650 ms of inactivity,
a Firestore transaction reads the latest document and merges before writing.
A document listener receives other devices' changes. Offline edits wait in the
local cache until reconnection or next login on that device.

users/{uid}/appData/state stores version 1 and a JSON payload. Built-in words
store differences against the bundled dictionary, custom words store all fields.
Keep old base entries available when expanding the dictionary. The single
document has a size limit. The app reports cloud errors and retains local edits.
Plan a versioned multi-document migration before large collections exceed it.

## Extending the app

For a personal deck, import or paste Markdown in Settings. For a shared deck,
append entries to words.json using an existing record as the template and give
them a deck name. Identical normalized headwords merge into one card. Add
grammar lessons with stable IDs and test items with zero-based answer indices.
Keep personal backups outside the repository.

Route every new mutation through saveStateLocal(). For new state fields, update
normalization, merge, cloud encoding and legacy JSON restore together. Verify
an old backup, two-device edits, offline reload and account switching before
release. For new static files, update the service worker asset list. Bump its
cache version when changing the shell. Future online navigations fetch fresh
files. An already-open screen picks up UI changes on reload.

## Version 2

The study-room interface uses `studyLogs`, `grammarMastered`, and the SRS fields
`newStreak` and `intervalHours`. Legacy learning cards become active, and
legacy mastered cards retain their status. Daily study durations start with
version 2. Firestore retains the version-1 document envelope.

After changing layout or utility classes, rebuild the committed stylesheet:

```sh
npm exec --yes --package=tailwindcss@3.4.17 -- tailwindcss -i custom.css -o styles.css --minify
```

Release versions appear in the header, asset URLs, service-worker cache, Git
tags, and CHANGELOG.md.

For 2.1 and later, shared decks load from data/words.json. Append entries with a deck name and a positive lesson number. Keep English headwords unique across the shared catalog because progress is keyed by normalized headword. The deck selector counts and sorts the merged catalog automatically. New releases must update the app and CSS URLs and matching precache entries together.
