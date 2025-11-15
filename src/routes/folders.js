// routes/folders.js
const express = require("express");
const Mailbox = require("../models/Mailbox");
const Folder = require("../models/Folder");
const { getImapClient, toNum } = require("../imap/client");

const router = express.Router();

// Create folder
router.post("/:mailboxId/create", async (req, res) => {
  try {
    const { path } = req.body;
    if (!path) return res.status(400).json({ error: "path required" });

    const mailbox = await Mailbox.findById(req.params.mailboxId);
    if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

    // optionally verify current user owns this mailbox here

    const { client } = await getImapClient(mailbox);
    try {
      await client.mailboxCreate(path);
      const info = await client.mailboxOpen(path);
      await Folder.findOneAndUpdate(
        { mailboxId: mailbox._id, path },
        { uidValidity: toNum(info.uidValidity) },
        { upsert: true }
      );
      return res.json({ ok: true });
    } finally {
      await client.logout().catch(() => {});
    }
  } catch (err) {
    console.error("create folder error", err);
    return res.status(500).json({ error: String(err) });
  }
});

// Rename folder
router.post("/:mailboxId/rename", async (req, res) => {
  try {
    const { from, to } = req.body;
    if (!from || !to) return res.status(400).json({ error: "from and to required" });

    const mailbox = await Mailbox.findById(req.params.mailboxId);
    if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

    const { client } = await getImapClient(mailbox);
    try {
      await client.mailboxRename(from, to);
      await Folder.deleteOne({ mailboxId: mailbox._id, path: from });
      // optionally insert/update new folder metadata for `to`
      return res.json({ ok: true });
    } finally {
      await client.logout().catch(() => {});
    }
  } catch (err) {
    console.error("rename folder error", err);
    return res.status(500).json({ error: String(err) });
  }
});

// Delete folder
router.delete("/:mailboxId/:path", async (req, res) => {
  try {
    const mailbox = await Mailbox.findById(req.params.mailboxId);
    if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

    const path = decodeURIComponent(req.params.path);
    if (!path) return res.status(400).json({ error: "path required" });

    const { client } = await getImapClient(mailbox);
    try {
      await client.mailboxDelete(path);
      await Folder.deleteOne({ mailboxId: mailbox._id, path });
      return res.json({ ok: true });
    } finally {
      await client.logout().catch(() => {});
    }
  } catch (err) {
    console.error("delete folder error", err);
    return res.status(500).json({ error: String(err) });
  }
});

// Subscribe / Unsubscribe
router.post("/:mailboxId/:path/subscribe", async (req, res) => {
  try {
    const mailbox = await Mailbox.findById(req.params.mailboxId);
    if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

    const path = decodeURIComponent(req.params.path);
    const { on } = req.body; // boolean

    const { client } = await getImapClient(mailbox);
    try {
      if (on) await client.subscribeMailbox(path);
      else await client.unsubscribeMailbox(path);
      return res.json({ ok: true });
    } finally {
      await client.logout().catch(() => {});
    }
  } catch (err) {
    console.error("subscribe error", err);
    return res.status(500).json({ error: String(err) });
  }
});

// List folders (server-side live)
router.get("/:mailboxId", async (req, res) => {
  try {
    const mailbox = await Mailbox.findById(req.params.mailboxId);
    if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

    const { client } = await getImapClient(mailbox);
    try {
      const out = [];
      for await (const box of client.list()) {
        // box.path, box.specialUse, box.attributes, box.delimiter
        out.push({
          path: box.path,
          specialUse: box.specialUse || box.specialuse || null,
          attributes: box.attributes || []
        });
      }
      return res.json(out);
    } finally {
      await client.logout().catch(() => {});
    }
  } catch (err) {
    console.error("list folders error", err);
    return res.status(500).json({ error: String(err) });
  }
});

module.exports = router;
