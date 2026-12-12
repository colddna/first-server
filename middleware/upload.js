import multer from 'multer';

// Image types we accept, and the extension each one is saved with.
// The extension comes from this list, never from the uploaded file's name.
export const IMAGE_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const upload = multer({
  // Keep the file in memory as req.file.buffer; storeFile() decides where it ends up.
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter(req, file, cb) {
    if (IMAGE_EXTENSIONS[file.mimetype]) return cb(null, true);
    const err = new Error('Only JPEG, PNG, WebP or GIF images are allowed');
    err.status = 400;
    cb(err);
  },
});

const acceptImage = upload.single('image');

// Runs multer for one file in the "image" field and turns its errors into JSON responses
// instead of letting them reach the generic error handler as 500s.
export function uploadImage(req, res, next) {
  acceptImage(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Image must be 5 MB or smaller' });
    }
    if (err instanceof multer.MulterError) {
      // e.g. the file was sent under a different field name, or more than one file was sent.
      return res.status(400).json({ error: 'Send one image in the "image" field' });
    }
    if (err.status === 400) {
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  });
}
