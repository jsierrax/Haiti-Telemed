import { createContext, useContext } from "react";
import type { Role } from "../vault";

/*
  Where a role's backup may be kept besides a downloaded file, from the build settings. Only the
  patient's: the clinic's, the administrator's and the researcher's backups hold other people's
  data or HRDF's keys, so they stay files the organization keeps.
*/
export type BackupConfig = { readonly googleClientId: string | null };

const BackupConfigContext = createContext<BackupConfig>({ googleClientId: null });

export const BackupConfigProvider = BackupConfigContext.Provider;

/** The Google client ID when `role` may keep its backup in Google Drive, else null. */
export function useGoogleDrive(role: Role): string | null {
  const { googleClientId } = useContext(BackupConfigContext);
  return role === "patient" ? googleClientId : null;
}
