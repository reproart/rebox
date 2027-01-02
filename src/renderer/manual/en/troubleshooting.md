# If something does not work

## The model does not use tools

- The model must support **tool use**. Rebox turns it on for models it does not know and turns it off after a server rejects tools (for vLLM start the server with `--enable-auto-tool-choice`). Check it in the model's settings under the provider.
- Look at the **hammer** in the input box: is the server on for this chat?
- A reply that stops with *tool step limit reached*: answer "continue", or raise the limit in Settings → Tools (MCP) → Tool Permissions.

## An empty reply from a small model

If a reply ends with reasoning only, Rebox continues it once and asks for the answer. If it is still empty, try a larger model or lower the thinking level (lightbulb).

## Web search says "no results" or asks for a key

Choose another provider in Settings → Web Search, or enter the key the message names. Bing needs none but may have limits.

Search services limit how often they answer (Brave's free plan: one request per second). Rebox spaces its searches a little over a second apart and tries again after a "too many requests" answer. If the service still fails, the model now gets the reason (for example *Web search failed: 429*) instead of an empty list, and an empty list means the service really found nothing.

## A page could not be read

Sites behind a login or a captcha cannot be read. If the page needs JavaScript, check that *Open pages that need JavaScript in a hidden browser window* is on. Some sites simply forbid automated access: ask the model to try another source.

If the site shows an anti-bot check ("Just a moment…", "Performing security verification", "blocked by network security"), Rebox waits a few seconds in case the check passes by itself; if it does not, the model gets the message *The site shows an anti-bot check that this app cannot pass* instead of the text of the check page, and should try another source. A different network (home instead of a server or VPN) often helps.

## A PDF has no text, or tables look wrong

- A scan needs an **OCR model** (Settings → Default Models).
- A table that could not be rebuilt reliably is shown as rows with a note. Open the PDF and check the numbers that matter.

## The knowledge base does not find a file

- Is it indexed? The list shows the status; failed files can be retried.
- A changed file in a connected folder is indexed again after the next update (automatic, or press **Update**).
- Large PDFs or scans need a Vision Model on the base.
- Did you select the base for this chat (the **book**)?

## A folder is not updating

- *The folder cannot be read now*: a disk is not connected, or the folder was renamed.
- *Changes cannot be followed in this folder*: a system limit; it is checked every few minutes instead.
- Turn on **Update automatically** or press **Update**.

## The Linux AppImage does not start

On Ubuntu 24.04: `sudo apt install libfuse2t64`.

## Linux with Wayland: the window or the shortcut behaves differently

Since 0.1.140 Rebox runs natively on Wayland (before, it went through the X11 layer). Text is sharper on scaled screens, but Wayland does not let an app choose where its window opens, and the global show/hide shortcut may not work. To run it through X11 as before, start it with `rebox --ozone-platform=x11`.

## macOS: a server on your network does not answer

The model list does not load, or a message ends with a network error, the server's log shows nothing, and the same server answers from another program or from `curl`. Since macOS 15 an app reaches other machines of your network only if you allow it:

1. Open **System Settings → Privacy & Security → Local Network** and switch Rebox on (if it is on already, switch it off and on), then restart Rebox.
2. **Rebox is not in the list?** macOS can fail to list an app without an Apple signature. Quit Rebox and start it from Terminal: `/Applications/Rebox.app/Contents/MacOS/Rebox`. A program started from Terminal needs no such permission, so this also tells you whether the permission is the cause.

A server reached through a VPN is not on the local network for macOS and needs no permission.

## macOS says the app is damaged or cannot be verified

Builds are not notarized. After copying to Applications run `xattr -cr /Applications/Rebox.app`, or right-click → Open.

## Windows shows "Windows protected your PC"

The installer is not code-signed: **More info → Run anyway**.

## Logs and reports

**Settings → General Settings → Data → If something is wrong → Export Logs** saves the log file. Tool arguments and results are not written to it.
