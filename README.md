<img src="assets/icon.svg" width="64" height="64" alt="">

# PrettyMD

A calm, local reader for Markdown files. Point it at a `.md` file and it opens as a clean, comfortable page in your browser: proper typography, highlighted code, tidy tables, a table of contents, and light, sepia and dark themes. It's built for the long, heading-heavy documents AI chats tend to produce.

Everything runs on your own computer. Nothing is uploaded anywhere, and the app works offline.

## What it does

- **Opens any Markdown file** by path, from the built-in file browser, by drag-and-drop, or from the terminal.
- **Reads well**: serif or sans text, adjustable size and line width, three themes (Auto follows your system).
- **Finds its way around long documents**: a contents sidebar that tracks where you are, a reading-progress bar, and a list of the other Markdown files in the same folder.
- **Understands what AI chats write**: code blocks with syntax colours and a Copy button, tables, checklists, GitHub-style callouts (`> [!NOTE]`, `> [!WARNING]` …), front matter, and Mermaid diagrams.
- **Live reload**: if the file changes on disk, the page updates and keeps your place.
- **Follows links** between Markdown files and shows images stored next to the document.
- **Prints cleanly** (or saves to PDF) without the app's buttons.

## Setup

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
cd prettymd
npm install
npm link        # optional: adds the `prettymd` command to your terminal
```

## Using it

```bash
prettymd notes.md            # open a file
prettymd ~/Documents/ai      # browse the Markdown files in a folder
prettymd                     # open the start page
prettymd stop                # stop the background server
```

The first command starts a small server in the background and opens your browser at `http://localhost:4747`. Later commands reuse it. Without `npm link`, use `node bin/prettymd.js notes.md` or `npm start`.

In the app:

| Keys | Action |
|---|---|
| `Ctrl/⌘ O` | Open a file (type to filter, or paste a path) |
| `Ctrl/⌘ B` | Show or hide the sidebar |
| `↑` `↓` `Enter` | Move and open in the file browser |
| `Backspace` (empty box) | Go up a folder |

Options: `--port 4848` uses another port, `--no-open` just prints the link, `--foreground` runs the server in the current terminal. `PRETTYMD_PORT` and `PRETTYMD_HOST` set defaults.

### Reading files that live on another machine

By default the server only accepts connections from the same computer. To read files on a server from your laptop, either run PrettyMD on the laptop, or start it on the server bound to a private network address (for example a Tailscale IP) with `--host <address>`. Anyone who can reach that address can read Markdown files and images on that machine, so never bind it to a public address.

## How it works

- `server.js` is a small Node web server with no dependencies beyond Node itself. It serves the page and offers read-only endpoints to read a Markdown file, list a folder, stream file-change events and fetch images. It only returns Markdown files and images, rejects requests addressed to unexpected host names, and sets a strict content security policy.
- `public/` is the reader page. `render.js` turns Markdown into HTML (using [marked](https://marked.js.org) and [highlight.js](https://highlightjs.org)); `app.js` cleans the HTML with [DOMPurify](https://github.com/cure53/DOMPurify) so a file can't run scripts, then adds the contents list, callouts, link handling and live reload. [Mermaid](https://mermaid.js.org) loads only when a document has a diagram.
- `bin/prettymd.js` is the terminal command.
- Fonts (Literata, Inter, JetBrains Mono) and all libraries are served from `node_modules`, so nothing is fetched from the internet.

Settings and the recent-files list are kept in your browser's local storage.

## Checks

```bash
npm test
```

Runs the renderer tests (front matter, slugs, link resolution, code highlighting and escaping) and the server tests (file reading, folder listing, refusing non-Markdown files, path-escape and host-name protection).
