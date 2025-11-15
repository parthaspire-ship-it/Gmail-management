// routes/connect.js
const express = require("express");
const Mailbox = require("../models/Mailbox");
const { encrypt, hasKey } = require("../lib/crypto");

const router = express.Router();

// Simple domain helpers
const isGmail = (email) =>
    String(email || "").toLowerCase().endsWith("@gmail.com") ||
    String(email || "").toLowerCase().endsWith("@googlemail.com");

const isOutlook = (email) => {
    const e = String(email || "").toLowerCase();
    return (
        e.endsWith("@outlook.com") ||
        e.endsWith("@hotmail.com") ||
        e.endsWith("@live.com") ||
        e.endsWith("@msn.com") ||
        e.endsWith("@office365.com")
    );
};

// Hostinger / Hostinagar / Hostingar heuristics
const isHostinagar = (email, imapHost) => {
    const e = String(email || "").toLowerCase();
    if (!e) return false;
    // If domain contains these vendor keywords
    if (e.includes("hostinger") || e.includes("hostinagar") || e.includes("hostingar") || e.includes("gostinagar")) return true;
    // If imapHost explicitly contains hostinger/hostinagar
    if (imapHost && String(imapHost).toLowerCase().includes("hostinger")) return true;
    return false;
};

/**
 * 1️⃣ AUTO-ROUTE BASED ON EMAIL
 * GET /connect?email=someone@gmail.com
 */
router.get("/", async (req, res) => {
    const email = String(req.query.email || "").trim();
    if (!email) return res.status(400).send("Missing ?email=");

    if (isGmail(email)) {
        return res.redirect(`/oauth/google?email=${encodeURIComponent(email)}`);
    }

    if (isOutlook(email)) {
        return res.redirect(`/oauth/microsoft?email=${encodeURIComponent(email)}`);
    }

    // If looks like Hostinger/Hostinagar domain, tell client to use custom/password flow
    // if (isHostinagar(email)) {
    //     // Redirect to custom connect endpoint (UI can prefill imapHost guess if you want)
    //     return res.redirect(`/connect/custom?email=${encodeURIComponent(email)}`);
    // }

    // Unknown — instruct to POST /connect/custom (or the UI can present a form)
    return res.status(400).json({
        message: "Unknown provider. Use POST /connect/custom to provide IMAP/SMTP host and password",
        email,
    });
});

/**
 * 2️⃣ CUSTOM IMAP CONNECTION (HOST + PORT + LOGIN)
 * POST /connect/custom
 *
 * Body:
 *  {
 *    email,
 *    imapHost,
 *    imapPort,
 *    imapSecure = true,
 *    smtpHost,
 *    smtpPort,
 *    smtpSecure = true,
 *    password,
 *    provider   // optional override: 'hostinagar'|'custom'|'cpanel' etc.
 *  }
 */


router.get("/custom", (req, res) => {
    const email = String(req.query.email || "").trim();
    if (!email) {
        return res.status(400).json({ error: "email query required, e.g. /connect/custom?email=user@example.com" });
    }

    // guess domain and hosts
    const domain = email.split("@")[1] || "";
    const guessImapHost = domain ? `mail.${domain}` : undefined;
    const guessSmtpHost = domain ? `mail.${domain}` : undefined;

    // hostinger / hostinagar heuristic
    const lc = email.toLowerCase();
    const isHostinagar = lc.includes("hostinger") || lc.includes("hostinagar") || lc.includes("hostingar") || lc.includes("gostinagar");

    // prefer env overrides for Hostinger/Hostinagar if provided
    const imapHost = isHostinagar
        ? (process.env.HOSTINGAR_IMAP_HOST || process.env.HOSTINGER_IMAP_HOST || guessImapHost)
        : (process.env.DEFAULT_IMAP_HOST || guessImapHost);

    const smtpHost = isHostinagar
        ? (process.env.HOSTINGAR_SMTP_HOST || process.env.HOSTINGER_SMTP_HOST || guessSmtpHost)
        : (process.env.DEFAULT_SMTP_HOST || guessSmtpHost);

    // default ports and TLS choices
    const defaultImapPort = Number(process.env.HOSTINGAR_IMAP_PORT || process.env.DEFAULT_IMAP_PORT || 993);
    const defaultSmtpPort = Number(process.env.HOSTINGAR_SMTP_PORT || process.env.DEFAULT_SMTP_PORT || 465);
    const defaultImapSecure = (process.env.HOSTINGAR_IMAP_SECURE || process.env.DEFAULT_IMAP_SECURE || "true") === "true";
    const defaultSmtpSecure = (process.env.HOSTINGAR_SMTP_SECURE || process.env.DEFAULT_SMTP_SECURE || "true") === "true";

    // Response JSON: useful for UI prefill
    return res.json({
        email,
        providerHint: isHostinagar ? "hostinagar" : "custom",
        guessImapHost: imapHost,
        guessImapPort: defaultImapPort,
        guessImapSecure: defaultImapSecure,
        guessSmtpHost: smtpHost,
        guessSmtpPort: defaultSmtpPort,
        guessSmtpSecure: defaultSmtpSecure,
        notes: "If these guesses are wrong the client should allow overriding imapHost/smtpHost/ports/secure. To create the mailbox call POST /connect/custom with email, imapHost, imapPort, password, etc."
    });

    // Optional: if you want browsers to land on a simple HTML form instead of JSON,
    // you can uncomment and return an HTML page here that posts to /connect/custom.
});

router.post("/custom", async (req, res) => {
    try {
        const {
            email,
            imapHost,
            imapPort,
            imapSecure = true,
            smtpHost,
            smtpPort,
            smtpSecure = true,
            password,
            provider: providerOverride,
        } = req.body || {};

        if (!email || !imapHost || !imapPort || !password) {
            return res.status(400).json({
                error: "Missing fields: email, imapHost, imapPort, password required"
            });
        }

        // Decide provider: explicit override > heuristic
        let provider = providerOverride ? String(providerOverride).toLowerCase() : null;
        if (!provider) {
            if (isHostinagar(email, imapHost)) provider = "hostinagar";
            else provider = "custom";
        }

        // Encrypt password when ENC_KEY present (hasKey)
        const storedPassword = hasKey() ? encrypt(password) : password;

        // Build mailbox custom settings
        const custom = {
            imap: { host: imapHost, port: Number(imapPort), secure: Boolean(imapSecure) },
        };
        if (smtpHost) custom.smtp = { host: smtpHost, port: Number(smtpPort || 465), secure: Boolean(smtpSecure) };

        const mailbox = await Mailbox.findOneAndUpdate(
            { email },
            {
                provider,
                custom,
                // store password on top-level for backward compatibility; consider moving into custom.authentication later
                password: storedPassword,
                // explicit flags to indicate auth type
                imapAuth: "password",
                smtpAuth: "password"
            },
            { upsert: true, new: true }
        );

        return res.json({
            message: provider === "hostinagar" ? "Hostinagar mailbox connected (password auth)" : "Custom IMAP mailbox connected",
            mailbox,
        });
    } catch (err) {
        console.error("connect/custom error", err);
        return res.status(500).json({ error: String(err) });
    }
});

module.exports = router;
