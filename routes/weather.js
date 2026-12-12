import express from 'express';

const router = express.Router();

const OWM_URL = 'https://api.openweathermap.org/data/2.5/weather';
const TIMEOUT_MS = 5000;

// GET /api/weather?city=London -> { city, temp, description }
router.get('/', async (req, res) => {
  const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
  if (!city) {
    return res.status(400).json({ error: 'city is required' });
  }

  const apiKey = process.env.OWM_KEY;
  if (!apiKey) {
    console.error('OWM_KEY is not set in .env');
    return res.status(500).json({ error: 'Weather service is not configured' });
  }

  // URLSearchParams encodes the city, so names with spaces or commas ("New York", "Paris,FR") work.
  const params = new URLSearchParams({ q: city, appid: apiKey, units: 'metric' });

  // Give up after 5 seconds instead of leaving the client waiting on a slow upstream.
  // The timer stays on until the body is read, so a response that stalls midway is cut off too.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${OWM_URL}?${params}`, { signal: controller.signal });

    if (response.status === 404) {
      return res.status(404).json({ error: `City not found: ${city}` });
    }
    if (!response.ok) {
      // 401 (bad or not-yet-active key), 429 (rate limit) and 5xx are all on their side
      // or ours, never the client's, so the client gets a 502.
      console.error(`OpenWeatherMap responded ${response.status}`);
      return res.status(502).json({ error: `Weather service error (status ${response.status})` });
    }

    const data = await response.json();
    const temp = data?.main?.temp;
    const description = data?.weather?.[0]?.description;
    if (typeof temp !== 'number' || typeof description !== 'string') {
      console.error('OpenWeatherMap sent an unexpected response shape');
      return res.status(502).json({ error: 'Weather service sent an unexpected response' });
    }

    res.json({ city: data.name ?? city, temp, description });
  } catch (err) {
    if (err.name === 'AbortError') {
      console.error(`OpenWeatherMap did not answer within ${TIMEOUT_MS} ms`);
      return res.status(504).json({ error: 'Weather service timed out' });
    }
    if (err instanceof SyntaxError) {
      console.error('OpenWeatherMap sent a body that is not valid JSON');
      return res.status(502).json({ error: 'Weather service sent an unexpected response' });
    }
    // Network failure: DNS, refused connection, reset.
    console.error('Weather request failed:', err.message);
    res.status(502).json({ error: 'Could not reach the weather service' });
  } finally {
    clearTimeout(timer);
  }
});

export default router;
