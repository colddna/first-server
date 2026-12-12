import express from 'express';
import Task from '../models/Task.js';
// Registers the User model so .populate('userId') can find it.
import '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import { uploadImage, handleUploadError, IMAGE_EXTENSIONS } from '../middleware/upload.js';
import { storeFile } from '../lib/storage.js';

const router = express.Router();

const EDITABLE_FIELDS = ['title', 'done', 'priority', 'dueDate'];
const SORTABLE_FIELDS = ['title', 'done', 'priority', 'dueDate', 'createdAt', 'updatedAt'];
// Every User field except the password hash, which must never leave the server.
const USER_FIELDS = '-password';
const MAX_LIMIT = 100;

// parseInt a query value; use the fallback if it isn't a whole number of 1 or more.
function toPositiveInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isSafeInteger(n) && n >= 1 ? n : fallback;
}

// Copy only fields the client may set, so they can't overwrite _id or timestamps.
function pickEditable(body = {}) {
  const updates = {};
  for (const field of EDITABLE_FIELDS) {
    if (body[field] !== undefined) updates[field] = body[field];
  }
  // Mongoose would turn "yes", "no", 1, "true" into booleans; keep done only if it's a real boolean.
  if (typeof updates.done !== 'boolean') delete updates.done;
  return updates;
}

// Turn an error from a database call into a safe response.
// The client only ever gets a short message; the real error stays in the server log.
function sendError(res, err) {
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((e) =>
      e.name === 'CastError' ? `Invalid value for ${e.path}` : e.message
    );
    return res.status(400).json({ error: messages.join(', ') });
  }
  if (err.name === 'CastError') {
    // A bad :id in the URL. In PUT, a bad body value (like dueDate) can also land here.
    const message = err.path === '_id' ? 'Invalid ID format' : `Invalid value for ${err.path}`;
    return res.status(400).json({ error: message });
  }
  console.error(err);
  return res.status(500).json({ error: 'Something went wrong' });
}

// Load the task in :id and check the caller owns it.
// Sends 404 if there's no such task, 403 if it belongs to someone else, and returns null in both cases;
// otherwise returns the task. Older tasks saved before userId existed have no owner, so they get 403 too.
async function findOwnTask(req, res) {
  const task = await Task.findById(req.params.id);
  if (!task) {
    res.status(404).json({ error: 'Not found' });
    return null;
  }
  if (task.userId?.toString() !== req.user.sub) {
    res.status(403).json({ error: 'Forbidden' });
    return null;
  }
  return task;
}

// GET /tasks is protected because tasks are personal and each one exposes its owner's email, name, and role.
router.get('/', requireAuth, async (req, res) => {
  // Only the caller's own tasks; the other query options below narrow this further.
  const filter = { userId: req.user.sub };
  // Query values are always strings, so turn "true" into a real boolean.
  if (req.query.done !== undefined) {
    filter.done = req.query.done === 'true';
  }

  // e.g. ?sort=title or ?sort=-createdAt; a leading - means descending.
  const { sort: requested } = req.query;
  let sort = '-createdAt';
  if (requested !== undefined && requested !== '') {
    // Only allow known fields, so a malformed value gets a 400 instead of crashing .sort().
    const fields = typeof requested === 'string' ? requested.trim().split(/\s+/) : [];
    const valid = fields.length > 0 && fields.every((f) => SORTABLE_FIELDS.includes(f.replace(/^-/, '')));
    if (!valid) {
      return res.status(400).json({ error: `sort must be one of: ${SORTABLE_FIELDS.join(', ')} (prefix with - for descending)` });
    }
    sort = fields.join(' ');
  }

  // e.g. ?page=2&limit=10. Missing or invalid values fall back to page 1, limit 20.
  const page = toPositiveInt(req.query.page, 1);
  const limit = Math.min(toPositiveInt(req.query.limit, 20), MAX_LIMIT);
  const skip = (page - 1) * limit;

  try {
    const tasks = await Task.find(filter).sort(sort).skip(skip).limit(limit).populate('userId', USER_FIELDS);
    res.json(tasks);
  } catch (err) {
    return sendError(res, err);
  }
});

// GET /tasks/:id is protected because a single task reveals its owner's details just like the list does.
router.get('/:id', requireAuth, async (req, res) => {
  try {
    // Check ownership before populate, while task.userId is still a plain id.
    const task = await findOwnTask(req, res);
    if (!task) return;

    await task.populate('userId', USER_FIELDS);
    res.status(200).json(task);
  } catch (err) {
    return sendError(res, err);
  }
});

router.post('/', requireAuth, async (req, res) => {
  const { title } = req.body ?? {};
  if (title === undefined || title === null) {
    return res.status(400).json({ error: 'Title is required' });
  }
  if (typeof title !== 'string') {
    return res.status(400).json({ error: 'Title must be a string' });
  }
  const trimmed = title.trim();
  if (trimmed.length < 1) {
    return res.status(400).json({ error: 'Title cannot be empty' });
  }
  if (trimmed.length > 200) {
    return res.status(400).json({ error: 'Title must be 200 characters or fewer' });
  }

  try {
    // The owner comes from the verified token, never the body, so a caller can only create tasks for themselves.
    const task = await Task.create({ title: trimmed, userId: req.user.sub });
    res.status(201).json(task);
  } catch (err) {
    return sendError(res, err);
  }
});

router.put('/:id', requireAuth, async (req, res) => {
  try {
    const task = await findOwnTask(req, res);
    if (!task) return;

    // save() runs the schema validators, so a bad priority or dueDate still gets a 400.
    task.set(pickEditable(req.body ?? {}));
    await task.save();
    res.status(200).json(task);
  } catch (err) {
    return sendError(res, err);
  }
});

// POST /tasks/:id/image with multipart/form-data, one file in the "image" field.
// requireAuth runs first, so anonymous uploads are refused before any file is read into memory.
// handleUploadError answers a file that breaks the size or type rule with a 400 (see middleware/upload.js).
router.post('/:id/image', requireAuth, uploadImage, handleUploadError, async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded: send an image in the "image" field' });
  }

  try {
    // Check ownership before storing anything, so nothing is written for someone else's task.
    const task = await findOwnTask(req, res);
    if (!task) return;

    // Our own name, not the uploader's: unique per upload and with an extension we chose.
    const filename = `${task.id}-${Date.now()}${IMAGE_EXTENSIONS[req.file.mimetype]}`;

    // Saves the FILE: the image bytes go to storage, and we get back where they can be loaded from.
    const url = await storeFile(req.file.buffer, filename);

    // Saves the URL: only that string is written to the task in MongoDB, never the image itself.
    task.imageUrl = url;
    await task.save();

    res.status(200).json(task);
  } catch (err) {
    return sendError(res, err);
  }
});

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const task = await findOwnTask(req, res);
    if (!task) return;

    await task.deleteOne();
    res.status(200).json({ message: 'Task deleted', task });
  } catch (err) {
    return sendError(res, err);
  }
});

export default router;
