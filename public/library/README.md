# Bundled playlists

`irealprolinks.txt` holds the standard playlists of the app iReal Pro as
`irealb://` links, as offered on https://www.irealpro.com/main-playlists (five
lines, six links, 2237 charts; state 2026-12-19). The chord charts come from
iReal Pro; this app only reads them. The button "Load the iReal Pro libraries"
in the Library view imports the whole file. Charts that this app cannot play are
listed as not read and skipped: 3 (time 9/8).

Check after changing the file: `npx vite-node scripts/check-library.ts public/library/irealprolinks.txt`
(2234 playable, 3 not read on 2026-12-19).
