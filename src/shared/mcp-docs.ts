/**
 * Rebox's built-in "Docs" MCP server: ranked search and section-by-section reading of the notes
 * and documentation in the folders shared with the Files server. Read-only. Like Files and Shell it
 * runs inside the main process (src/main/mcp/docs-server.ts) and is configured as a stdio server
 * with this command; its arguments are the folders.
 */
export const DOCS_SERVER_ID = 'docs'
export const DOCS_SERVER_COMMAND = 'rebox:docs'
