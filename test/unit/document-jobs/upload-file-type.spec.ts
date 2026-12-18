import { fileTypeFromName } from '../../../src/document-jobs/upload-file-type';

describe('fileTypeFromName', () => {
  it.each([
    ['invoice.pdf', 'application/pdf', 'pdf'],
    ['scan.PNG', 'image/png', 'png'],
    ['photo.jpg', 'image/jpeg', 'jpg'],
    ['photo.JPEG', 'image/jpeg', 'jpg'],
    ['archive.2024.pdf', 'application/pdf', 'pdf'],
  ])('accepts %s as %s', (name, mimeType, extension) => {
    expect(fileTypeFromName(name)).toEqual({ mimeType, extension });
  });

  it.each(['virus.exe', 'invoice.pdf.exe', 'notes.txt', 'README', '.pdf', 'image.gif', ''])(
    'rejects %p',
    (name) => {
      expect(fileTypeFromName(name)).toBeNull();
    },
  );

  it('does not match inherited object keys', () => {
    expect(fileTypeFromName('x.constructor')).toBeNull();
    expect(fileTypeFromName('x.__proto__')).toBeNull();
  });
});
