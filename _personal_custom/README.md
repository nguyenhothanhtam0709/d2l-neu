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

The server reads the generated `_book/` HTML on each request and injects
the reader assets into the response. It does not edit the source or built
HTML files. It stores annotations in `_personal_custom/highlights.json`,
which can be committed with Git to preserve your notes.
The exact selected text and
surrounding context are used to restore highlights after edits to a page;
an ambiguous or missing quotation is skipped.

Use `--port`, `--book`, or `--data` to select an alternative port,
rendered book directory, or annotation file. Run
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
