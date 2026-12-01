/**
 * Davanti al nome di ogni file che l’app salva o condivide (backup, Excel, PDF, immagini), per non confonderlo con
 * quelli di l’app di Rombiolo, che altrimenti si chiamerebbero allo stesso modo.
 */
export const APP_FILE_PREFIX = "multisede-";

export function appFileName(name: string): string {
  return name.startsWith(APP_FILE_PREFIX) ? name : `${APP_FILE_PREFIX}${name}`;
}
