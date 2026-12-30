# Personal highlights and notes

Run the book's usual HTML build, then start the personal reader:

```sh
make html
./_personal_custom/start.sh
```

Open http://127.0.0.1:8000/. Select text inside a book page and choose one
of five colors, or select **Note** to save a note with the default yellow
highlight. Click an existing highlight to change its color, edit its note,
or delete it. Clear a note and save to remove the note while retaining the
highlight. A selection overlapping an existing highlight opens its controls.
Click a formula to highlight it in full, or select text and formulas together.
Formula highlights support the same colors and notes.

The server reads the generated `_book/` HTML on each request and injects
the reader assets into the response. It does not edit the source or built
HTML files. It stores one JSON file per annotated page under `_personal_custom/highlights/`,
for example `highlights/chapter_attention/queries-keys-values.html.json`.
These files can be committed with Git to preserve your notes. The old
`highlights.json` is automatically migrated and removed after verification.
Selected text, LaTeX formulas and surrounding context are used to restore
highlights after edits to a page;
an ambiguous or missing quotation is skipped.

Use `--port`, `--book`, or `--data` to select an alternative port,
rendered book directory, or annotation directory. An existing `--data` JSON
file is migrated to a sibling directory of the same name without `.json`. Run
`./_personal_custom/start.sh --help` for details.

To run in the background on port 4003 with tmux and Tailscale TCP forwarding:

```sh
./_personal_custom/start.sh start
./_personal_custom/start.sh status
./_personal_custom/start.sh attach
./_personal_custom/start.sh stop
```

Open `http://<tailscale-ip>:4003/` on a device connected to your tailnet.
Use `PORT=4004 ./_personal_custom/start.sh start` for a different port.
