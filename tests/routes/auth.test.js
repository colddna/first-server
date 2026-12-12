import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import app from '../../app.js';
import Task from '../../models/Task.js';
import User from '../../models/User.js';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../testDb.js';
import { resetRateLimits } from '../../routes/auth.js';

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
  await resetRateLimits();
});

afterAll(async () => {
  await disconnectTestDb();
});

// Sign up and log in through the real routes, returning the new user's token.
async function signUpAndLogIn(email, password, name) {
  await request(app).post('/signup').send({ email, password, name });
  const res = await request(app).post('/login').send({ email, password });
  return res.body.token;
}

describe('POST /signup', () => {
  test('creates a user and stores a bcrypt hash, not the plaintext password', async () => {
    const plaintext = 'correct-horse-battery';

    const res = await request(app)
      .post('/signup')
      .send({ email: 'new@example.com', password: plaintext, name: 'New User' });

    expect(res.status).toBe(201);
    expect(res.body.email).toBe('new@example.com');
    // The response must never include the password, hashed or not.
    expect(res.body.password).toBeUndefined();

    const saved = await User.findOne({ email: 'new@example.com' });
    expect(saved).not.toBeNull();
    expect(saved.password).not.toBe(plaintext);
    // A bcrypt hash looks like $2a$10$ or $2b$10$ followed by 53 more characters.
    expect(saved.password).toMatch(/^\$2[aby]\$\d{2}\$.{53}$/);
    expect(await bcrypt.compare(plaintext, saved.password)).toBe(true);
  });
});

describe('POST /login', () => {
  beforeEach(async () => {
    // The model's pre-save hook hashes this password.
    await User.create({ email: 'login@example.com', password: 'right-password', name: 'Login User' });
  });

  test('returns 200 and a token for the correct credentials', async () => {
    const res = await request(app)
      .post('/login')
      .send({ email: 'login@example.com', password: 'right-password' });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');

    // The token must be a real JWT, signed with our secret, for this user.
    const user = await User.findOne({ email: 'login@example.com' });
    const payload = jwt.verify(res.body.token, process.env.JWT_SECRET);
    expect(payload.sub).toBe(user._id.toString());
  });

  test('returns 401 and no token for a wrong password', async () => {
    const res = await request(app)
      .post('/login')
      .send({ email: 'login@example.com', password: 'wrong-password' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Invalid email or password' });
    expect(res.body.token).toBeUndefined();
  });
});

describe('Protected routes', () => {
  test('GET /tasks without an Authorization header returns 401', async () => {
    const res = await request(app).get('/tasks');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Authorization header missing' });
  });

  test('GET /tasks with a malformed token returns 401', async () => {
    const res = await request(app).get('/tasks').set('Authorization', 'Bearer not-a-real-token');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Invalid token' });
  });

  test('GET /tasks with an expired token returns 401', async () => {
    const user = await User.create({ email: 'expired@example.com', password: 'password-x', name: 'Expired' });
    const now = Math.floor(Date.now() / 1000);
    // Signed with the real secret, so the only thing wrong with it is that it expired a minute ago.
    const expired = jwt.sign({ sub: user._id.toString(), iat: now - 3600, exp: now - 60 }, process.env.JWT_SECRET);

    const res = await request(app).get('/tasks').set('Authorization', `Bearer ${expired}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Token expired' });

    // Control: the same claims with a future expiry are accepted, so the 401 above was caused by the expiry alone.
    const fresh = jwt.sign({ sub: user._id.toString(), iat: now, exp: now + 3600 }, process.env.JWT_SECRET);
    const ok = await request(app).get('/tasks').set('Authorization', `Bearer ${fresh}`);
    expect(ok.status).toBe(200);
  });

  test("returns 403 when user B tries to delete user A's task, and the task survives", async () => {
    const tokenA = await signUpAndLogIn('a@example.com', 'password-a', 'User A');
    const tokenB = await signUpAndLogIn('b@example.com', 'password-b', 'User B');

    const created = await request(app)
      .post('/tasks')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: "A's task" });
    expect(created.status).toBe(201);

    const res = await request(app)
      .delete(`/tasks/${created.body._id}`)
      .set('Authorization', `Bearer ${tokenB}`);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
    expect(await Task.findById(created.body._id)).not.toBeNull();
  });
});

describe('Rate limiting', () => {
  const TOO_MANY = { error: 'Too many attempts. Please wait a minute and try again.' };

  test('blocks the 6th login in a minute with 429, even with the right password', async () => {
    await User.create({ email: 'limited@example.com', password: 'right-password', name: 'Limited' });

    // 5 wrong guesses use up the allowance; each one still reaches the route and gets a normal 401.
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post('/login').send({ email: 'limited@example.com', password: 'wrong-guess' });
      expect(res.status).toBe(401);
    }

    // The 6th is stopped before the route runs, so the correct password doesn't get a token.
    const res = await request(app).post('/login').send({ email: 'limited@example.com', password: 'right-password' });

    expect(res.status).toBe(429);
    expect(res.body).toEqual(TOO_MANY);
    expect(res.body.token).toBeUndefined();
    expect(res.headers['retry-after']).toBeDefined();
  });

  test('blocks the 6th signup in a minute with 429 and creates no user', async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post('/signup')
        .send({ email: `user${i}@example.com`, password: 'password-123', name: `User ${i}` });
      expect(res.status).toBe(201);
    }

    const res = await request(app)
      .post('/signup')
      .send({ email: 'user6@example.com', password: 'password-123', name: 'User 6' });

    expect(res.status).toBe(429);
    expect(res.body).toEqual(TOO_MANY);
    expect(await User.findOne({ email: 'user6@example.com' })).toBeNull();
  });

  test('counts login and signup separately', async () => {
    for (let i = 0; i < 6; i++) {
      await request(app).post('/login').send({ email: 'nobody@example.com', password: 'wrong-guess' });
    }
    const blocked = await request(app).post('/login').send({ email: 'nobody@example.com', password: 'wrong-guess' });
    expect(blocked.status).toBe(429);

    // Login is used up, but signup still has its own 5 attempts.
    const res = await request(app)
      .post('/signup')
      .send({ email: 'fresh@example.com', password: 'password-123', name: 'Fresh' });
    expect(res.status).toBe(201);
  });

  test('does not limit other routes', async () => {
    for (let i = 0; i < 7; i++) {
      await request(app).post('/login').send({ email: 'nobody@example.com', password: 'wrong-guess' });
    }

    const res = await request(app).get('/api/hello');
    expect(res.status).toBe(200);
  });
});
