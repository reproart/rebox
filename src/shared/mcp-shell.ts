/**
 * Rebox's built-in "Shell" MCP server: runs shell commands and Python on the user's computer.
 * Off by default. Like Files, it runs inside the main process and is configured as a stdio
 * server. Every run is confirmed in a native dialog of the main process (not in the page), so
 * nothing in the renderer can start a command by itself; the renderer's own approval dialog is
 * skipped for this server.
 */
export const SHELL_SERVER_ID = 'shell'
export const SHELL_SERVER_COMMAND = 'rebox:shell'
