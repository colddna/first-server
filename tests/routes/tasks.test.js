import request from 'supertest';
import app from '../../app.js';
import Task from '../../models/Task.js';
import User from '../../models/User.js';
import { connectTestDb, clearTestDb, disconnectTestDb } from '../testDb.js';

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

  test('returns 401 without a token and creates nothing', async () => {
    const res = await request(app)
      .post('/tasks')
      .send({ title: 'Sneaky', userId: user._id.toString() });

    expect(res.status).toBe(401);
    expect(await Task.countDocuments()).toBe(0);
  });
});
