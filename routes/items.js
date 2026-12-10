import express from 'express';
import mongoose from 'mongoose';
import Task from '../models/Task.js';
// Registers the User model so .populate('userId') can find it.
import '../models/User.js';

const router = express.Router();

const EDITABLE_FIELDS = ['title', 'done', 'priority', 'dueDate'];
const SORTABLE_FIELDS = ['title', 'done', 'priority', 'dueDate', 'createdAt', 'updatedAt'];
// Every User field except the password hash, which must never leave the server.
const USER_FIELDS = '-passwordHash';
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

// Bad client input becomes a 400; anything else goes on to the error handler as a 500.
function handleBadInput(res, err) {
  if (err instanceof mongoose.Error.ValidationError) {
    const messages = Object.values(err.errors).map((e) =>
      e.name === 'CastError' ? `Invalid value for ${e.path}` : e.message
    );
    return res.status(400).json({ error: messages.join(', ') });
  }
  if (err instanceof mongoose.Error.CastError) {
    return res.status(400).json({ error: `Invalid value for ${err.path}` });
  }
  throw err;
}

router.get('/', async (req, res) => {
  const filter = {};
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

  const tasks = await Task.find(filter).sort(sort).skip(skip).limit(limit).populate('userId', USER_FIELDS);
  res.json(tasks);
});

router.get('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: 'Task not found' });
  }

  const task = await Task.findById(req.params.id).populate('userId', USER_FIELDS);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  res.status(200).json(task);
});

router.post('/', async (req, res) => {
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
    // userId is set only on create, so PUT can't move a task to another user.
    const task = await Task.create({ ...pickEditable(req.body ?? {}), userId: req.body.userId });
    res.status(201).json(task);
  } catch (err) {
    return handleBadInput(res, err);
  }
});

router.put('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: 'Task not found' });
  }

  try {
    const task = await Task.findByIdAndUpdate(req.params.id, pickEditable(req.body ?? {}), {
      returnDocument: 'after',
      runValidators: true,
    });
    if (!task) return res.status(404).json({ error: 'Task not found' });

    res.status(200).json(task);
  } catch (err) {
    return handleBadInput(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ error: 'Task not found' });
  }

  const task = await Task.findByIdAndDelete(req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  res.status(200).json({ message: 'Task deleted', task });
});

export default router;
