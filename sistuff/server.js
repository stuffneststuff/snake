const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

// Needed when hosted behind a reverse proxy like Render or Fly.io
app.set("trust proxy", 1);

app.use(express.json());

// Allow requests from your frontend origin(s) and send/receive cookies
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow server-to-server / curl / same-origin requests with no Origin header
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  })
);

app.use(
  session({
    name: "stuffnest.sid",
    secret: process.env.SESSION_SECRET || "change-this-to-a-long-random-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      // Use "none" + secure:true if your frontend is on a DIFFERENT domain (e.g., GitHub Pages + Render)
      // Use "lax" if your frontend and backend share the same domain
      sameSite: process.env.COOKIE_SAME_SITE || "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
    },
  })
);

// Quick check to see if the server is running
app.get("/health", (req, res) => {
  res.json({ ok: true });
});

// Step A: Frontend calls this BEFORE opening Stuffnest sign-in
app.get("/auth/nonce", (req, res) => {
  const nonce = crypto.randomBytes(16).toString("hex");
  req.session.nonce = nonce;
  req.session.save((err) => {
    if (err) {
      console.error("Session save error:", err);
      return res.status(500).json({ error: "session_error" });
    }
    res.json({ nonce });
  });
});

// Step B: Frontend sends { token } here after Stuffnest sign-in succeeds
app.post("/auth/stuffnest", async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token) {
      return res.status(400).json({ error: "missing_token" });
    }

    const apiUrl = process.env.STUFFNEST_API;
    const clientId = process.env.STUFFNEST_CLIENT_ID;
    const clientSecret = process.env.STUFFNEST_CLIENT_SECRET;

    if (!apiUrl || !clientId || !clientSecret) {
      return res.status(500).json({ error: "server_not_configured" });
    }

    const r = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "verifySignIn",
        token,
        nonce: req.session.nonce,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    // Consume nonce so it can't be replayed
    delete req.session.nonce;

    const v = await r.json();
    if (!v.valid) {
      return res.status(401).json({ error: v.error || "invalid_token" });
    }

    // Use prefixed sub as the stable account key
    req.session.userId = "stuffnest:" + v.sub;
    req.session.userName = v.name;
    req.session.userPicture = v.picture || null;

    req.session.save((err) => {
      if (err) {
        console.error("Session save error:", err);
        return res.status(500).json({ error: "session_error" });
      }
      res.json({
        ok: true,
        userId: req.session.userId,
        name: req.session.userName,
        picture: req.session.userPicture,
      });
    });
  } catch (err) {
    console.error("Verify error:", err);
    res.status(500).json({ error: "verification_failed" });
  }
});

// Step C: Check who is currently logged in
app.get("/me", (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ authenticated: false });
  }
  res.json({
    authenticated: true,
    userId: req.session.userId,
    name: req.session.userName,
    picture: req.session.userPicture,
  });
});

// Log out
app.post("/auth/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("stuffnest.sid");
    res.json({ ok: true });
  });
});

app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
