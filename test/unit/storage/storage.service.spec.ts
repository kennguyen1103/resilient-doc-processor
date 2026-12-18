import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageService } from '../../../src/storage/storage.service';
import { testConfig } from '../../support/test-config';

describe('StorageService', () => {
  let root: string;
  let storage: StorageService;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'storage-spec-'));
    // A directory that does not exist yet: save() creates it.
    storage = new StorageService(testConfig({ UPLOAD_DIR: join(root, 'uploads') }));
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  it('saves under a random name with the given extension and resolves it', async () => {
    const path = await storage.save(Buffer.from('%PDF-1.7'), 'pdf');
    expect(path).toMatch(/^[0-9a-f-]{36}\.pdf$/);
    expect(storage.resolve(path)).toBe(join(root, 'uploads', path));
    expect(await readFile(storage.resolve(path), 'utf8')).toBe('%PDF-1.7');
  });

  it('gives every file its own name', async () => {
    const a = await storage.save(Buffer.from('same'), 'png');
    const b = await storage.save(Buffer.from('same'), 'png');
    expect(a).not.toBe(b);
  });

  it('reads a stored file back', async () => {
    const path = await storage.save(Buffer.from('%PDF-1.7 content'), 'pdf');
    expect((await storage.read(path)).toString()).toBe('%PDF-1.7 content');
  });

  it('deletes a file, and ignores one that is already gone', async () => {
    const path = await storage.save(Buffer.from('x'), 'jpg');
    await storage.delete(path);
    await expect(readFile(storage.resolve(path))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(storage.delete(path)).resolves.toBeUndefined();
  });

  it('never resolves outside the upload directory', () => {
    expect(storage.resolve('../../etc/passwd')).toBe(join(root, 'uploads', 'passwd'));
  });
});
