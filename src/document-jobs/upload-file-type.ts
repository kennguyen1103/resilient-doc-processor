import { extname } from 'node:path';

export interface UploadFileType {
  readonly mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  /** Extension used for the stored file. */
  readonly extension: 'pdf' | 'png' | 'jpg';
}

const BY_EXTENSION: Readonly<Record<string, UploadFileType>> = {
  '.pdf': { mimeType: 'application/pdf', extension: 'pdf' },
  '.png': { mimeType: 'image/png', extension: 'png' },
  '.jpg': { mimeType: 'image/jpeg', extension: 'jpg' },
  '.jpeg': { mimeType: 'image/jpeg', extension: 'jpg' },
};

/**
 * The accepted type for an uploaded file name, or null if it is not supported.
 *
 * Deliberately lenient for now (agreed deviation from T07): the type comes from the file name's
 * extension only, not from the file's first bytes, so a renamed binary is accepted. The
 * client's Content-Type is ignored.
 */
export function fileTypeFromName(fileName: string): UploadFileType | null {
  const extension = extname(fileName).toLowerCase();
  return Object.hasOwn(BY_EXTENSION, extension) ? BY_EXTENSION[extension] : null;
}
