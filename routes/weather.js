import express from 'express';

const router = express.Router();

const OWM_URL = 'https://api.openweathermap.org/data/2.5/weather';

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

  let response;
  try {
    // Give up after 5 seconds instead of leaving the client waiting on a slow upstream.
    response = await fetch(`${OWM_URL}?${params}`, { signal: AbortSignal.timeout(5000) });
  } catch (err) {
    console.error('Weather request failed:', err.message);
    return res.status(502).json({ error: 'Weather service unavailable' });
  }

  if (response.status === 404) {
    return res.status(404).json({ error: 'City not found' });
  }
  if (!response.ok) {
    // A 401 here means the API key is wrong; that's our problem, not the client's, so it's a 502.
    console.error(`OpenWeatherMap responded ${response.status}`);
    return res.status(502).json({ error: 'Weather service unavailable' });
  }

  const data = await response.json();
  res.json({
    city: data.name,
    temp: data.main.temp,
    description: data.weather[0].description,
  });
});

export default router;
