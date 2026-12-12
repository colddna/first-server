import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { rateLimit, MemoryStore } from 'express-rate-limit';
import User from '../models/User.js';

const router = express.Router();

// Each route counts in its own store, so logging in doesn't use up signup attempts and vice versa.
const signupStore = new MemoryStore();
const loginStore = new MemoryStore();

// Allows 5 requests per IP per minute, to slow down password guessing and mass signups.
function authLimiter(store) {
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8', // RateLimit and RateLimit-Policy headers tell clients where they stand
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please wait a minute and try again.' },
    store,
  });
}

const signupLimiter = authLimiter(signupStore);
const loginLimiter = authLimiter(loginStore);

// Clears every IP's count. Tests call this between tests, the way they empty the database,
// so each test starts with a fresh 5 attempts instead of inheriting the previous test's count.
export async function resetRateLimits() {
  await Promise.all([signupStore.resetAll(), loginStore.resetAll()]);
}

// Something@something.something, with no spaces. Good enough to catch typos, not a full RFC check.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same message for "no such user" and "wrong password", so a caller can't tell which emails are registered.
const INVALID_LOGIN = 'Invalid email or password';

// A real bcrypt hash (cost 10) to compare against when the email isn't found. This makes a
// missing user take as long as a wrong password, so response time doesn't reveal the difference.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-never-matches', 10);

router.post('/signup', signupLimiter, async (req, res) => {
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

router.post('/login', loginLimiter, async (req, res) => {
  // 1. Read email and password. They must be strings: an object like { "$ne": null }
  //    would otherwise turn findOne into "any user whose email isn't null".
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    // 2. Find the user. Emails are stored trimmed and lowercased, so match that.
    const user = await User.findOne({ email: email.trim().toLowerCase() });

    // 3. Compare the password. With no user, compare against a dummy hash anyway (see DUMMY_HASH).
    const passwordMatches = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    if (!user || !passwordMatches) {
      return res.status(401).json({ error: INVALID_LOGIN });
    }

    // 4. Sign a token that expires in 1 hour.
    const token = jwt.sign(
      { sub: user._id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // 5. Send the token and a hand-built user object, so the password hash is never included.
    return res.status(200).json({
      token,
      user: { id: user._id, email: user.email, name: user.name, role: user.role },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Something went wrong' });
  }
});

export default router;
