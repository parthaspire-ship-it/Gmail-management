const jwt = require("jsonwebtoken");

function auth(req, res, next) {
  const hdr = req.headers.authorization || "";
  const token = hdr.startsWith("Bearer ") ? hdr.slice(7) : null;
  if (!token) return res.status(401).json({ error: "missing token" });
  try {
    const payload = jwt.verify(token, process.env.APP_JWT_SECRET);
    req.user = payload; // { userId, email, role }
    return next();
  } catch {
    return res.status(401).json({ error: "invalid token" });
  }
}

module.exports = { auth };
