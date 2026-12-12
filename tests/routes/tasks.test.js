import request from 'supertest';
import app from '../../app.js';
import Task from '../../models/Task.js';
import User from '../../models/User.js';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../testDb.js';
import { resetRateLimits } from '../../routes/auth.js';

// Every task needs an owner, so each test gets a fresh user to attach tasks to,
// plus a login token for the routes that require one.
let user;
let token;

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(async () => {
  user = await User.create({ email: 'tester@example.com', password: 'test-password', name: 'Tester' });
  const login = await request(app).post('/login').send({ email: 'tester@example.com', password: 'test-password' });
  token = login.body.token;
});

afterEach(async () => {
  await clearTestDb();
  await resetRateLimits();
});

afterAll(async () => {
  await disconnectTestDb();
});

describe('GET /tasks', () => {
  test('returns an array', async () => {
    await Task.create({ title: 'First', userId: user._id });
    await Task.create({ title: 'Second', userId: user._id });

    const res = await request(app).get('/tasks').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(2);
  });

  test("returns only the caller's tasks", async () => {
    const otherUser = await User.create({ email: 'other@example.com', password: 'other-password', name: 'Other' });
    await Task.create({ title: 'Mine', userId: user._id });
    await Task.create({ title: 'Theirs', userId: otherUser._id });

    const res = await request(app).get('/tasks').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.map((t) => t.title)).toEqual(['Mine']);
  });

  test('returns 401 without a token and no task data', async () => {
    await Task.create({ title: 'Private', userId: user._id });

    const res = await request(app).get('/tasks');

    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('tester@example.com');
  });
});

describe('GET /tasks/:id', () => {
  test('returns one task', async () => {
    const task = await Task.create({ title: 'Find me', userId: user._id });

    const res = await request(app).get(`/tasks/${task._id}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(false);
    expect(res.body._id).toBe(task._id.toString());
    expect(res.body.title).toBe('Find me');
  });

  test("returns 403 for another user's task, without its data", async () => {
    const otherUser = await User.create({ email: 'other@example.com', password: 'other-password', name: 'Other' });
    const theirTask = await Task.create({ title: 'Their secret', userId: otherUser._id });

    const res = await request(app).get(`/tasks/${theirTask._id}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
  });

  test('returns 403, not a crash, for an old task with no owner', async () => {
    // Inserted directly, skipping the schema, like tasks saved before userId was required.
    const { insertedId } = await Task.collection.insertOne({ title: 'Ownerless', done: false });

    const res = await request(app).get(`/tasks/${insertedId}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });
});

describe('POST /tasks', () => {
  test('creates a task', async () => {
    const res = await request(app)
      .post('/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Write tests', userId: user._id.toString() });

    expect(res.status).toBe(201);
    expect(res.body.title).toBe('Write tests');
    expect(res.body._id).toBeDefined();
  });

  test('returns 400 when the required title is missing', async () => {
    const res = await request(app)
      .post('/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ userId: user._id.toString() });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Title is required' });
    expect(await Task.countDocuments()).toBe(0);
  });

  test('sets the owner from the token, ignoring any userId in the body', async () => {
    const otherUser = await User.create({ email: 'other@example.com', password: 'other-password', name: 'Other' });

    const res = await request(app)
      .post('/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Mine, not theirs', userId: otherUser._id.toString() });

    expect(res.status).toBe(201);
    expect(res.body.userId).toBe(user._id.toString());
    const saved = await Task.findById(res.body._id);
    expect(saved.userId.toString()).toBe(user._id.toString());
  });

  test('returns 401 without a token and creates nothing', async () => {
    const res = await request(app)
      .post('/tasks')
      .send({ title: 'Sneaky', userId: user._id.toString() });

    expect(res.status).toBe(401);
    expect(await Task.countDocuments()).toBe(0);
  });
});

describe('PUT /tasks/:id', () => {
  test('updates your own task', async () => {
    const task = await Task.create({ title: 'Old title', userId: user._id });

    const res = await request(app)
      .put(`/tasks/${task._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'New title', done: true });

    expect(res.status).toBe(200);
    expect(res.body.title).toBe('New title');
    expect(res.body.done).toBe(true);
  });

  test("returns 403 for another user's task and leaves it unchanged", async () => {
    const otherUser = await User.create({ email: 'other@example.com', password: 'other-password', name: 'Other' });
    const theirTask = await Task.create({ title: 'Their task', userId: otherUser._id });

    const res = await request(app)
      .put(`/tasks/${theirTask._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Hijacked' });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
    expect((await Task.findById(theirTask._id)).title).toBe('Their task');
  });

  test('returns 404 for a task that does not exist', async () => {
    const res = await request(app)
      .put('/tasks/000000000000000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Nothing here' });

    expect(res.status).toBe(404);
  });

  test('returns 400 for an invalid priority on your own task', async () => {
    const task = await Task.create({ title: 'Mine', userId: user._id });

    const res = await request(app)
      .put(`/tasks/${task._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ priority: 'urgent' });

    expect(res.status).toBe(400);
  });
});

describe('DELETE /tasks/:id', () => {
  test('deletes your own task', async () => {
    const task = await Task.create({ title: 'Delete me', userId: user._id });

    const res = await request(app).delete(`/tasks/${task._id}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(await Task.findById(task._id)).toBeNull();
  });

  test("returns 403 for another user's task and does not delete it", async () => {
    const otherUser = await User.create({ email: 'other@example.com', password: 'other-password', name: 'Other' });
    const theirTask = await Task.create({ title: 'Keep me', userId: otherUser._id });

    const res = await request(app).delete(`/tasks/${theirTask._id}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
    expect(await Task.findById(theirTask._id)).not.toBeNull();
  });

  test('returns 404 for a task that does not exist', async () => {
    const res = await request(app).delete('/tasks/000000000000000000000000').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });
});
