import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '../config/app-config';

/**
 * Uploaded files on local disk under `UPLOAD_DIR` (a volume shared by the API and the worker).
 * Callers keep only the returned relative path; `resolve()` turns it into an absolute one.
 */
@Injectable()
export class StorageService {
  private readonly root: string;

  constructor(config: AppConfig) {
    this.root = resolve(config.upload.dir);
  }

  /** Writes the file under a random name and returns its path relative to `UPLOAD_DIR`. */
  async save(content: Buffer, extension: string): Promise<string> {
    await mkdir(this.root, { recursive: true });
    const relativePath = `${randomUUID()}.${extension}`;
    // `wx`: never overwrite an existing file.
    await writeFile(join(this.root, relativePath), content, { flag: 'wx' });
    return relativePath;
  }

  /** Content of a stored file. Sensitive: never log it. */
  read(relativePath: string): Promise<Buffer> {
    return readFile(this.resolve(relativePath));
  }

  /** Removes a stored file; a file that is already gone is not an error. */
  async delete(relativePath: string): Promise<void> {
    try {
      await unlink(this.resolve(relativePath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  /** Absolute path of a stored file. Only the file name is used, so it cannot leave the root. */
  resolve(relativePath: string): string {
    return join(this.root, basename(relativePath));
  }
}
