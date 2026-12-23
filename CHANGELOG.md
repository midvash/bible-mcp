# Changelog

Notable changes to the Bible MCP server. Merges to `main` deploy to `mcp.midvash.com`, so changes
since the last tagged release are listed by month.

## Since v1.1.0

### 2026-12

- Fixed search in Japanese text with dakuten, and Korean substring search (#36).
- Exact-phrase search now works in Japanese and Chinese (#37).

### 2026-11

- `list_books` labels its results in the requested language, with English as the default (#29).
- `compare_passage` writes the book name in the language of each version (#31).
- `reader_url` points to the reader's final address, covers the whole verse range and uses the
  version's language (#32, #33). Passage titles link to the reader (#34).
- Removed `vdc` from the catalog: 118 versions in 68 languages (#35).

### 2026-10

- Passage view for the ChatGPT plugin, and a `reader_url` in the results of `get_passage`,
  `get_verse` and `get_chapter` (#8).
- The catalog now holds only versions that are free to redistribute. Versions with reserved rights
  were removed and free versions added in many more languages
  (#6, #7, #9, #10, #15, #16, #18, #19, #22, #23, #24, #25).
- The default version is now the Berean Standard Bible (`bsb`) (#11).
- Arabic search finds words typed without vowel marks (#12), and Hebrew search no longer needs a
  book filter (#13).
- A request for a version with reserved rights gets the free version in the same language instead,
  and `list_versions` answers in English (#25).

### 2026-07

- `search_bible` uses a full-text index with ranked results (#1).
- New tools: `search_study`, `get_commentary` (#1), `get_cross_references` and `get_strongs` (#2).
- References can cross chapters, cover whole chapters and list several passages in one call (#2).
- Six tools return structured data alongside the Markdown (#2).
- Added resources, prompts and completions (#2).
- Rate limits count each tool call, and OAuth redirects are limited to known clients (#1).

## [1.1.0] - 2026-07-04

- Added `search_bible` for keyword and phrase search in a selected Bible version.
- Added `compare_passage` for comparing passages across multiple versions.
- Added Glama ownership metadata and improved the tool descriptions.
- Added tests for reference parsing, book lookup, connection filters and version listing.

[1.1.0]: https://github.com/midvash/bible-mcp/releases/tag/v1.1.0
