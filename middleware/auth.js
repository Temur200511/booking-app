const jwt = require('jsonwebtoken');

// Checks the JWT from the httpOnly cookie. If valid, puts { id, role } on req.user.
function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies.token;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    req.user = { id: payload.id, role: payload.role };
    return next();
  } catch (err) {
    // Expired, tampered with, or signed with a different secret
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

// Must run after requireAuth. Allows only admins (authorisation).
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  return next();
}

module.exports = { requireAuth, requireAdmin };
