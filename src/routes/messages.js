// routes/messages.js
const express = require("express");
const Mailbox = require("../models/Mailbox");
const Message = require("../models/Message");
const { sendMail } = require("../smtp/send");

const router = express.Router();

// simple list with optional mailbox filter + pagination
router.get("/", async (req, res) => {
  try {
    const { mailboxId, page = 1, limit = 50 } = req.query;
    const q = {};
    if (mailboxId) q.mailboxId = mailboxId;

    const pageNum = Math.max(1, Number(page) || 1);
    const lim = Math.min(500, Math.max(1, Number(limit) || 50));

    const items = await Message.find(q)
      .sort({ date: -1 })
      .skip((pageNum - 1) * lim)
      .limit(lim)
      .lean();

    return res.json({ page: pageNum, limit: lim, items });
  } catch (err) {
    console.error("list messages error", err);
    return res.status(500).json({ error: String(err) });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const msg = await Message.findById(req.params.id).lean();
    if (!msg) return res.status(404).json({ error: "Not found" });
    return res.json(msg);
  } catch (err) {
    console.error("get message error", err);
    return res.status(500).json({ error: String(err) });
  }
});

// Send mail using the generic sendMail(mailbox, msg)
router.post("/send/:mailboxId", async (req, res) => {
  try {
    const mailbox = await Mailbox.findById(req.params.mailboxId);
    if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

    // optional: confirm current user owns mailbox

    const { from, to, subject, text, html, cc, bcc, attachments } = req.body;
    if (!from || !to) return res.status(400).json({ error: "from and to are required" });

    // attachments should be an array of nodemailer attachments if provided
    const info = await sendMail(mailbox, { from, to, subject, text, html, cc, bcc, attachments });

    // you may want to append to Sent folder via IMAP or rely on SMTP/server to save sent item
    return res.status(202).json(info);
  } catch (err) {
    console.error("send message error", err);
    return res.status(500).json({ error: String(err) });
  }
});

module.exports = router;
