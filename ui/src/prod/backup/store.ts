/*
  Where a backup file can be kept, other than downloaded to this device: each provider (Google
  Drive now; Dropbox and OneDrive planned) implements this interface. Only the backup's encrypted
  text is ever handed over (vault.ts, exportBackup): the provider sees that a file exists, its
  name, size and dates, never what it holds.
*/

/** One backup kept with a provider. */
export type BackupEntry = {
  /** The provider's ID for the file. */
  readonly id: string;
  readonly name: string;
  /** When it was last changed, as the provider reports it (ISO 8601). */
  readonly modified: string;
  readonly size: number;
};

export interface BackupStore {
  /** Stores a backup's text under `name`; returns the new file's entry. */
  save(name: string, text: string): Promise<BackupEntry>;
  /** The backups kept, newest first, optionally only those whose name starts with `prefix`. */
  list(prefix?: string): Promise<BackupEntry[]>;
  /** A backup's text. */
  load(id: string): Promise<string>;
  /** Deletes a backup. */
  remove(id: string): Promise<void>;
}

/** The file name a role's backups get, with the day they were made: telesphoros-patient-backup-… */
export const backupPrefix = (role: string) => `telesphoros-${role}-backup-`;
export const backupName = (role: string, now = new Date()) =>
  `${backupPrefix(role)}${now.toISOString().slice(0, 10)}.json`;
