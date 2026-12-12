import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import app from '../../app.js';
import Task from '../../models/Task.js';
import User from '../../models/User.js';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../testDb.js';

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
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
