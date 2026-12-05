/** One automatic copy of config.json (settings and My Copilots; not chats), see src/main/config-backups.ts */
export interface ConfigBackupInfo {
  filename: string
  createdAt: number
  size: number
  /** the file parses; a damaged copy cannot be restored */
  valid: boolean
  providers: number
  copilots: number
}
