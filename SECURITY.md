# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Report it privately through GitHub:
**Security → Report a vulnerability** on the [Rebox repository](https://github.com/reproart/rebox/security/advisories/new).

Say which version you tested (About → version), on which system, and how to reproduce the problem.
Rebox is a small project kept by one person: expect an answer within about a week, and a fix as fast
as the severity allows. When a fix is released the report may be published with credit to you, unless
you prefer to stay anonymous.

## Supported versions

Only the **latest release**. Rebox updates itself from GitHub releases (sidebar banner, or
About → Check Update); fixes are not backported.

## What counts

Rebox lets a model read and change files, run commands and call tools, so the interesting problems are
the ones where something happens that the user did not allow:

- leaving a shared Files folder (symlinks, `..`, new paths), or changing files without the diff and the undo;
- running a command or an MCP server without the user's confirmation;
- reading private addresses through the page reader (the SSRF guard) or its redirects;
- text from a web page, a file or a model reply running code in the app, or reaching the app's
  channels to the main process;
- leaking API keys, tokens or chats to a place the user did not choose.

Not security problems of Rebox: what a command or tool does after the user approved it; a model
following instructions the user gave it; a compromised computer or a profile folder that other
people can read; the behavior of a third-party MCP server or provider.

## What is known

The code review of 2026-12-01 ([docs/review-2026-12-01.md](docs/review-2026-12-01.md)) and the plan in
[TODO.md](TODO.md) list the open hardening work, among it: provider keys and other secrets are kept
encrypted in `config.json` with the system's secret storage (plain text, in a file readable by the owner
only, `0600`, where there is no keyring, e.g. Linux without one) but the page itself uses them in the clear; the main window runs
with `webSecurity: false`. The page has a Content-Security-Policy (only the app's own scripts run, no
`eval`; connections stay open because providers are the user's choice, see `src/shared/csp.ts`), and HTML
artifacts run in a sandboxed frame from their own `rebox-artifact:` scheme. Pictures in answers are fetched by the main process (`rebox-image:` scheme, `src/main/answer-images.ts`: no private addresses, only image types, size cap) and a web picture is shown only if its address came from the chat's own sources. System scripts of a copilot's skills (`src/main/skill-system-script.ts`) are programs started on the user's computer: they run only after a native dialog of the main process shows the whole script, an allowance is bound to the SHA-256 of the exact text and kept in a file only the main process writes, and arguments are never joined into a command line. A report about one of these is
welcome if it shows a way to use it that the document does not describe.
