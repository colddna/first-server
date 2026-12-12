import multer from 'multer';

// Rule 2, the type whitelist: the only types accepted, and the extension each is saved with.
// The extension comes from this list, never from the uploaded file's name.
export const IMAGE_EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

// Rule 1, the size cap.
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

// The 400 message for each rule, so the client is told exactly which one the file broke.
export const UPLOAD_ERRORS = {
  tooLarge: 'File too large: images must be 5 MB or smaller',
  wrongType: 'File type not allowed: only PNG, JPEG or WebP images are accepted',
  wrongField: 'Send one image in the "image" field',
};

const upload = multer({
  // Keep the file in memory as req.file.buffer; storeFile() decides where it ends up.
  storage: multer.memoryStorage(),
  // Rule 1: multer stops reading once a file passes 5 MB and fails with LIMIT_FILE_SIZE,
  // so an oversized upload is never held in memory in full. files: 1 refuses a second file.
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  // Rule 2: runs before the file's bytes are read. Anything not on the whitelist is refused
  // with an error marked as a file-type failure, which handleUploadError turns into a 400.
  fileFilter(req, file, cb) {
    if (IMAGE_EXTENSIONS[file.mimetype]) return cb(null, true);
    const err = new Error(UPLOAD_ERRORS.wrongType);
    err.code = 'INVALID_FILE_TYPE';
    cb(err);
  },
});

// Accepts one file in the "image" field, as req.file. Errors go to handleUploadError.
export const uploadImage = upload.single('image');

// Error-handling middleware for uploadImage (Express knows it by its four arguments).
// Put it right after uploadImage in the route: Express skips it when the upload succeeds,
// and jumps to it when multer fails. Every rejected file gets a 400 naming the rule it broke,
// never a 500 or a stack trace; anything else goes on to the app's own error handler.
export function handleUploadError(err, req, res, next) {
  // Rule 1: over the 5 MB cap.
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: UPLOAD_ERRORS.tooLarge });
  }
  // Rule 2: not PNG, JPEG or WebP.
  if (err.code === 'INVALID_FILE_TYPE') {
    return res.status(400).json({ error: UPLOAD_ERRORS.wrongType });
  }
  // Any other multer complaint: the file came under another field name, or more than one came.
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: UPLOAD_ERRORS.wrongField });
  }
  return next(err);
}
