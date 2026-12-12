import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Files land in <project>/uploads unless UPLOAD_DIR says otherwise (the tests point it at a temp folder).
const DEFAULT_UPLOAD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'uploads');

export function uploadDir() {
  return process.env.UPLOAD_DIR ?? DEFAULT_UPLOAD_DIR;
}

// Saves the bytes somewhere and returns a URL the browser can load them from.
// This is the only function that knows files live on local disk: to move to S3 or Cloudinary,
// rewrite its body to upload the buffer there and return the URL they give back.
export async function storeFile(buffer, filename) {
  // basename() strips any folder parts, so a filename can never write outside the upload folder.
  const safeName = path.basename(filename);
  const dir = uploadDir();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, safeName), buffer);

  const baseUrl = process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 4000}`;
  return `${baseUrl}/uploads/${safeName}`;
}
