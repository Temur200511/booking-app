require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const servicesRouter = require('./routes/services');
const staffRouter = require('./routes/staff');
const appointmentsRouter = require('./routes/appointments');
const authRouter = require('./routes/auth');

const app = express();
const PORT = process.env.PORT || 3000;

// Parse JSON bodies; reject bodies larger than 10 KB
app.use(express.json({ limit: '10kb' }));
// Parse cookies so the JWT can be read from req.cookies.token
app.use(cookieParser());

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/services', servicesRouter);
app.use('/api/staff', staffRouter);
app.use('/api/appointments', appointmentsRouter);
app.use('/api/auth', authRouter);

// Unknown API routes -> 404
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Central error handler -> 500 (details are logged, not sent to the client)
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// In Express 5 the callback also receives startup errors (e.g. port already in use)
app.listen(PORT, (err) => {
  if (err) {
    console.error(`Failed to start server on port ${PORT}:`, err.code || err.message);
    process.exit(1);
  }
  console.log(`Server running on port ${PORT}`);
});
