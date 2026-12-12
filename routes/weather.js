import express from 'express';

const router = express.Router();

const OWM_URL = 'https://api.openweathermap.org/data/2.5/weather';
const TIMEOUT_MS = 5000;

// In-memory cache keyed by city. A result younger than FRESH_MS is served without calling
// OpenWeatherMap at all, which keeps repeat lookups well under their rate limit. If a live
// call fails, a result younger than STALE_MS is served instead of an error.
const FRESH_MS = 10 * 60 * 1000;
const STALE_MS = 60 * 60 * 1000;
// Cap the number of cities kept so arbitrary ?city= values can't grow memory without limit.
const MAX_ENTRIES = 100;
const cache = new Map(); // key -> { weather, savedAt }

// "London", "london " and "LONDON" are the same lookup.
function cacheKey(city) {
  return city.toLowerCase();
}

function remember(key, weather) {
  cache.delete(key); // re-insert so this key becomes the newest in the Map's order
  cache.set(key, { weather, savedAt: Date.now() });
  if (cache.size > MAX_ENTRIES) {
    cache.delete(cache.keys().next().value); // drop the oldest entry
  }
}

// Calls OpenWeatherMap once. Never throws: returns the HTTP status and JSON body to send.
async function fetchWeather(city, apiKey) {
  // URLSearchParams encodes the city, so names with spaces or commas ("New York", "Paris,FR") work.
  const params = new URLSearchParams({ q: city, appid: apiKey, units: 'metric' });

  // Give up after 5 seconds instead of leaving the client waiting on a slow upstream.
  // The timer stays on until the body is read, so a response that stalls midway is cut off too.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${OWM_URL}?${params}`, { signal: controller.signal });

    if (response.status === 404) {
      return { status: 404, body: { error: `City not found: ${city}` } };
    }
    if (!response.ok) {
      // 401 (bad or not-yet-active key), 429 (rate limit) and 5xx are all on their side
      // or ours, never the client's, so the client gets a 502.
      console.error(`OpenWeatherMap responded ${response.status}`);
      return { status: 502, body: { error: `Weather service error (status ${response.status})` } };
    }

    const data = await response.json();
    const temp = data?.main?.temp;
    const description = data?.weather?.[0]?.description;
    if (typeof temp !== 'number' || typeof description !== 'string') {
      console.error('OpenWeatherMap sent an unexpected response shape');
      return { status: 502, body: { error: 'Weather service sent an unexpected response' } };
    }

    return { status: 200, body: { city: data.name ?? city, temp, description } };
  } catch (err) {
    if (err.name === 'AbortError') {
      console.error(`OpenWeatherMap did not answer within ${TIMEOUT_MS} ms`);
      return { status: 504, body: { error: 'Weather service timed out' } };
    }
    if (err instanceof SyntaxError) {
      console.error('OpenWeatherMap sent a body that is not valid JSON');
      return { status: 502, body: { error: 'Weather service sent an unexpected response' } };
    }
    // Network failure: DNS, refused connection, reset.
    console.error('Weather request failed:', err.message);
    return { status: 502, body: { error: 'Weather service did not respond' } };
  } finally {
    clearTimeout(timer);
  }
}

// GET /api/weather?city=London -> { city, temp, description }
// The X-Cache header says where the answer came from: HIT (fresh cache), MISS (live call)
// or STALE (live call failed, older cached result served instead).
router.get('/', async (req, res) => {
  const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
  if (!city) {
    return res.status(400).json({ error: 'city is required' });
  }

  const key = cacheKey(city);
  const cached = cache.get(key);
  const age = cached ? Date.now() - cached.savedAt : Infinity;

  if (age < FRESH_MS) {
    res.set('X-Cache', 'HIT');
    return res.json(cached.weather);
  }

  const apiKey = process.env.OWM_KEY;
  if (!apiKey) {
    console.error('OWM_KEY is not set in .env');
    return res.status(500).json({ error: 'Weather service is not configured' });
  }

  const { status, body } = await fetchWeather(city, apiKey);

  if (status === 200) {
    remember(key, body);
    res.set('X-Cache', 'MISS');
    return res.json(body);
  }

  // Their service failed (502/504): fall back to a recent result rather than an error.
  // A 404 is a real answer (no such city), so it never falls back.
  if (status >= 500 && age < STALE_MS) {
    console.error(`Serving cached weather for "${city}" (${Math.round(age / 1000)}s old)`);
    res.set('X-Cache', 'STALE');
    return res.json(cached.weather);
  }

  res.status(status).json(body);
});

export default router;
