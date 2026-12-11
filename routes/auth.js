import express from 'express';
import User from '../models/User.js';

const router = express.Router();

// Something@something.something, with no spaces. Good enough to catch typos, not a full RFC check.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/signup', async (req, res) => {
  // 1. Take only these three fields. Anything else (role, _id, createdAt...) is ignored.
  const { email, password, name } = req.body ?? {};

  // 2. Validate before touching the database.
  if (typeof email !== 'string' || typeof password !== 'string' || typeof name !== 'string') {
    return res.status(400).json({ error: 'Email, password, and name are required' });
  }
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  if (!cleanEmail || !password || !cleanName) {
    return res.status(400).json({ error: 'Email, password, and name are required' });
  }
  if (!EMAIL_PATTERN.test(cleanEmail)) {
    return res.status(400).json({ error: 'Email must be a valid email address' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  try {
    // 3. Refuse an email that's already taken.
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    // 4. Create the user. The model's pre-save hook hashes the password.
    const user = await User.create({ email: cleanEmail, password, name: cleanName });

    // 5. Build the response by hand from safe fields, so the password hash can never be included.
    return res.status(201).json({ id: user._id, email: user.email, name: user.name });
  } catch (err) {
    // Two signups for the same email at the same moment can both pass step 3;
    // the unique index then rejects the second one with code 11000.
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Email already registered' });
    }
    if (err.name === 'ValidationError') {
      const messages = Object.values(err.errors).map((e) => e.message);
      return res.status(400).json({ error: messages.join(', ') });
    }
    console.error(err);
    return res.status(500).json({ error: 'Something went wrong' });
  }
});

export default router;
