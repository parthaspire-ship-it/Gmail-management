// const express = require("express");
// const Mailbox = require("../models/Mailbox");
// const Message = require("../models/Message");
// const { getImapClient } = require("../imap/client");
// const { sendMail } = require("../smtp/send");
// const { simpleParser } = require("mailparser");

// const router = express.Router();

// // Mark read/unread or add/remove flags
// // body: { add: ["\\Seen"], remove: ["\\Flagged"] } OR { seen: true|false }
// router.post("/:mailboxId/:messageId/flags", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const m = await Message.findById(req.params.messageId);
//   if (!m) return res.status(404).json({ error: "Message not found" });

//   const { client } = await getImapClient(mailbox);
//   try {
//     await client.mailboxOpen(m.folderPath);
//     const seq = { uid: m.uid };

//     if (typeof req.body.seen === "boolean") {
//       if (req.body.seen) await client.messageFlagsAdd(seq, ["\\Seen"]);
//       else await client.messageFlagsRemove(seq, ["\\Seen"]);
//     }
//     if (Array.isArray(req.body.add) && req.body.add.length) {
//       await client.messageFlagsAdd(seq, req.body.add);
//     }
//     if (Array.isArray(req.body.remove) && req.body.remove.length) {
//       await client.messageFlagsRemove(seq, req.body.remove);
//     }

//     res.json({ ok: true });
//   } finally { await client.logout(); }
// });

// // Move to another folder
// // body: { to: "Archive" }
// router.post("/:mailboxId/:messageId/move", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const m = await Message.findById(req.params.messageId);
//   if (!m) return res.status(404).json({ error: "Message not found" });

//   const { to } = req.body;
//   if (!to) return res.status(400).json({ error: "to required" });

//   const { client } = await getImapClient(mailbox);
//   try {
//     await client.mailboxOpen(m.folderPath);
//     await client.messageMove({ uid: m.uid }, to);
//     res.json({ ok: true });
//   } finally { await client.logout(); }
// });

// // Copy to another folder
// router.post("/:mailboxId/:messageId/copy", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const m = await Message.findById(req.params.messageId);
//   if (!m) return res.status(404).json({ error: "Message not found" });

//   const { to } = req.body;
//   if (!to) return res.status(400).json({ error: "to required" });

//   const { client } = await getImapClient(mailbox);
//   try {
//     await client.mailboxOpen(m.folderPath);
//     await client.messageCopy({ uid: m.uid }, to);
//     res.json({ ok: true });
//   } finally { await client.logout(); }
// });

// // Delete (move to Trash for Gmail) or hard-expunge
// // body: { hard?: true }  (danger!)
// router.delete("/:mailboxId/:messageId", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const m = await Message.findById(req.params.messageId);
//   if (!m) return res.status(404).json({ error: "Message not found" });

//   const { hard } = req.body || {};

//   const { client } = await getImapClient(mailbox);
//   try {
//     if (hard) {
//       await client.mailboxOpen(m.folderPath);
//       await client.messageDelete({ uid: m.uid }); // flags \Deleted + expunge for Gmail
//     } else {
//       // Gmail "Trash" path can vary; this works on English accounts
//       await client.messageMove({ uid: m.uid }, "[Gmail]/Trash");
//     }
//     res.json({ ok: true });
//   } finally { await client.logout(); }
// });

// // Expunge by UID(s) in a folder (danger)
// // body: { folder:"INBOX", uids:[123,124] }
// router.post("/:mailboxId/expunge", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const { folder, uids } = req.body || {};
//   if (!folder || !Array.isArray(uids) || !uids.length) {
//     return res.status(400).json({ error: "folder and uids[] required" });
//   }

//   const { client } = await getImapClient(mailbox);
//   try {
//     await client.mailboxOpen(folder);
//     for (const uid of uids) await client.messageDelete({ uid });
//     res.json({ ok: true });
//   } finally { await client.logout(); }
// });

// // Save Draft (APPEND to Drafts)
// router.post("/:mailboxId/draft", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const { raw, subject, from, to, text, html } = req.body;
//   const { client } = await getImapClient(mailbox);
//   try {
//     await client.append("[Gmail]/Drafts",
//       raw || buildRaw({ from, to, subject, text, html }),
//       { flags: ["\\Draft"], internalDate: new Date() }
//     );
//     res.json({ ok: true });
//   } finally { await client.logout(); }
// });

// // Reply
// // body: { text?, html? }
// router.post("/:mailboxId/:messageId/reply", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const m = await Message.findById(req.params.messageId);
//   if (!m) return res.status(404).json({ error: "Message not found" });

//   const replyTo = m.fromAddr;
//   const subject = m.subject?.startsWith("Re:") ? m.subject : `Re: ${m.subject || ""}`;
//   const refs = []; // if you store References/Message-ID, append here

//   const info = await sendMail(mailbox, {
//     from: mailbox.email,
//     to: replyTo,
//     subject,
//     text: req.body.text || `On ${m.date?.toISOString() || ""}, ${m.fromAddr} wrote:\n\n${m.textBody || ""}`,
//     html: req.body.html || undefined,
//     headers: {
//       "In-Reply-To": m.msgId || undefined,
//       "References": [m.msgId, ...refs].filter(Boolean).join(" ")
//     }
//   });

//   res.json(info);
// });

// // Forward
// // body: { to: "target@example.com", text?, html? }
// router.post("/:mailboxId/:messageId/forward", async (req, res) => {
//   const mailbox = await Mailbox.findById(req.params.mailboxId);
//   if (!mailbox) return res.status(404).json({ error: "Mailbox not found" });

//   const m = await Message.findById(req.params.messageId);
//   if (!m) return res.status(404).json({ error: "Message not found" });

//   const { to, text, html } = req.body;
//   if (!to) return res.status(400).json({ error: "to required" });

//   const subject = m.subject?.startsWith("Fwd:") ? m.subject : `Fwd: ${m.subject || ""}`;

//   const info = await sendMail(mailbox, {
//     from: mailbox.email,
//     to,
//     subject,
//     text: text || (`---------- Forwarded message ---------\nFrom: ${m.fromAddr}\nSubject: ${m.subject}\nDate: ${m.date}\n\n${m.textBody || ""}`),
//     html: html || m.htmlBody || undefined
//   });

//   res.json(info);
// });

// // Build a minimal raw rfc822 if you want to append drafts without nodemailer
// function buildRaw({ from, to, subject, text, html }) {
//   const date = new Date().toUTCString();
//   const boundary = "b1_" + Math.random().toString(36).slice(2);
//   if (html) {
//     return [
//       `From: ${from}`,
//       `To: ${Array.isArray(to) ? to.join(", ") : to}`,
//       `Subject: ${subject || ""}`,
//       `Date: ${date}`,
//       "MIME-Version: 1.0",
//       `Content-Type: multipart/alternative; boundary="${boundary}"`,
//       "",
//       `--${boundary}`,
//       "Content-Type: text/plain; charset=UTF-8",
//       "",
//       text || "",
//       `--${boundary}`,
//       "Content-Type: text/html; charset=UTF-8",
//       "",
//       html,
//       `--${boundary}--`,
//       ""
//     ].join("\r\n");
//   }
//   return [
//     `From: ${from}`,
//     `To: ${Array.isArray(to) ? to.join(", ") : to}`,
//     `Subject: ${subject || ""}`,
//     `Date: ${date}`,
//     "MIME-Version: 1.0",
//     "Content-Type: text/plain; charset=UTF-8",
//     "",
//     text || "",
//     ""
//   ].join("\r\n");
// }

// module.exports = router;



// routes/messages.js
const express = require('express');
const Mailbox = require('../models/Mailbox');
const Message = require('../models/Message');
const Folder = require('../models/Folder');
const { getImapClient } = require('../imap/client'); // returns { client, toNum, meta }
const { sendMail } = require('../smtp/send');
const { simpleParser } = require('mailparser');

const router = express.Router();

function uidToNum(v) { return typeof v === 'bigint' ? Number(v) : Number(v || 0); }

// helper to pick provider-specific folder names (fallback to common defaults)
function getSpecialFolder(mailbox, type) {
  // mailbox may explicitly set these fields; otherwise choose defaults per provider/email
  if (!mailbox) return null;
  if (type === 'trash') return mailbox.trashFolder || mailbox.trash || (mailbox.provider === 'gmail' ? '[Gmail]/Trash' : (mailbox.provider === 'microsoft' ? 'Deleted Items' : 'Trash'));
  if (type === 'drafts') return mailbox.draftsFolder || mailbox.drafts || (mailbox.provider === 'gmail' ? '[Gmail]/Drafts' : 'Drafts');
  if (type === 'sent') return mailbox.sentFolder || mailbox.sent || (mailbox.provider === 'gmail' ? '[Gmail]/Sent Mail' : 'Sent');
  return null;
}

// common: open mailbox and return (client, current folder info)
async function openFolder(client, folderPath) {
  await client.mailboxOpen(folderPath);
  return;
}

// MARK FLAGS
router.post('/:mailboxId/:messageId/flags', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const m = await Message.findById(req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found' });

  const { client } = await getImapClient(mailbox);

  try {
    await client.mailboxOpen(m.folderPath || 'INBOX');

    const seq = { uid: uidToNum(m.uid) };

    if (typeof req.body.seen === 'boolean') {
      if (req.body.seen) await client.messageFlagsAdd(seq, ['\\Seen']);
      else await client.messageFlagsRemove(seq, ['\\Seen']);
    }
    if (Array.isArray(req.body.add) && req.body.add.length) {
      await client.messageFlagsAdd(seq, req.body.add);
    }
    if (Array.isArray(req.body.remove) && req.body.remove.length) {
      await client.messageFlagsRemove(seq, req.body.remove);
    }

    // reflect flags change in DB (retrieve flags from server or combine)
    // Here we just update DB to include any added/removed flags from body
    const newFlags = Array.from(new Set([...(m.flags || [])]
      .filter(f => !((req.body.remove || []).includes(f)))
      .concat(req.body.add || [])));

    await Message.updateOne({ _id: m._id }, { flags: newFlags });

    res.json({ ok: true });
  } catch (err) {
    console.error('flags error', err);
    res.status(500).json({ error: String(err) });
  } finally {
    await client.logout().catch(() => {});
  }
});

// MOVE
router.post('/:mailboxId/:messageId/move', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const m = await Message.findById(req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found' });

  const { to } = req.body;
  if (!to) return res.status(400).json({ error: 'to required' });

  const { client } = await getImapClient(mailbox);

  try {
    await client.mailboxOpen(m.folderPath || 'INBOX');

    // ensure destination exists (optional)
    try {
      await client.mailboxOpen(to);
    } catch (e) {
      // try to create destination mailbox if missing
      try { await client.mailboxCreate(to); } catch (_) { /* ignore create errors */ }
    }

    await client.messageMove({ uid: uidToNum(m.uid) }, to);

    // update DB to reflect new folderPath
    await Message.updateOne({ _id: m._id }, { folderPath: to });

    res.json({ ok: true });
  } catch (err) {
    console.error('move error', err);
    res.status(500).json({ error: String(err) });
  } finally {
    await client.logout().catch(() => {});
  }
});

// COPY
router.post('/:mailboxId/:messageId/copy', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const m = await Message.findById(req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found' });

  const { to } = req.body;
  if (!to) return res.status(400).json({ error: 'to required' });

  const { client } = await getImapClient(mailbox);

  try {
    await client.mailboxOpen(m.folderPath || 'INBOX');

    try {
      await client.mailboxOpen(to);
    } catch (_) {
      try { await client.mailboxCreate(to); } catch (_) {}
    }

    await client.messageCopy({ uid: uidToNum(m.uid) }, to);

    // Optionally create a DB entry for the copied message or leave server-side copy only.
    // If you want a DB entry, you could fetch the new message UID via status or fetch and upsert.
    res.json({ ok: true });
  } catch (err) {
    console.error('copy error', err);
    res.status(500).json({ error: String(err) });
  } finally {
    await client.logout().catch(() => {});
  }
});

// DELETE (move to trash or hard delete)
router.delete('/:mailboxId/:messageId', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const m = await Message.findById(req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found' });

  const { hard } = req.body || {};

  const { client } = await getImapClient(mailbox);

  try {
    if (hard) {
      await client.mailboxOpen(m.folderPath || 'INBOX');
      await client.messageDelete({ uid: uidToNum(m.uid) }); // deletes/expunges
      // update DB: mark as deleted or remove
      await Message.deleteOne({ _id: m._id });
    } else {
      const trash = getSpecialFolder(mailbox, 'trash') || 'Trash';
      await client.messageMove({ uid: uidToNum(m.uid) }, trash);
      // update DB folderPath to trash
      await Message.updateOne({ _id: m._id }, { folderPath: trash });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('delete error', err);
    res.status(500).json({ error: String(err) });
  } finally {
    await client.logout().catch(() => {});
  }
});

// EXPUNGE (danger)
router.post('/:mailboxId/expunge', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const { folder, uids } = req.body || {};
  if (!folder || !Array.isArray(uids) || !uids.length) return res.status(400).json({ error: 'folder and uids[] required' });

  const { client } = await getImapClient(mailbox);

  try {
    await client.mailboxOpen(folder);
    for (const uid of uids) {
      await client.messageDelete({ uid: uidToNum(uid) });
      // optionally remove from DB
      await Message.deleteOne({ mailboxId: mailbox._id, folderPath: folder, uid: uidToNum(uid) });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('expunge error', err);
    res.status(500).json({ error: String(err) });
  } finally {
    await client.logout().catch(() => {});
  }
});

// SAVE DRAFT (APPEND)
router.post('/:mailboxId/draft', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const { raw, subject, from, to, text, html } = req.body;

  const { client } = await getImapClient(mailbox);

  try {
    const drafts = getSpecialFolder(mailbox, 'drafts') || 'Drafts';
    const data = raw || buildRaw({ from, to, subject, text, html });
    await client.append(drafts, data, { flags: ['\\Draft'], internalDate: new Date() });
    res.json({ ok: true });
  } catch (err) {
    console.error('draft append error', err);
    res.status(500).json({ error: String(err) });
  } finally {
    await client.logout().catch(() => {});
  }
});

// REPLY
router.post('/:mailboxId/:messageId/reply', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const m = await Message.findById(req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found' });

  const replyTo = m.fromAddr;
  const subject = m.subject?.startsWith('Re:') ? m.subject : `Re: ${m.subject || ''}`;
  const refs = []; // add stored references if you keep them

  try {
    const info = await sendMail(mailbox, {
      from: mailbox.email,
      to: replyTo,
      subject,
      text: req.body.text || `On ${m.date?.toISOString() || ''}, ${m.fromAddr} wrote:\n\n${m.textBody || ''}`,
      html: req.body.html || undefined,
      headers: {
        'In-Reply-To': m.msgId || undefined,
        'References': [m.msgId, ...refs].filter(Boolean).join(' ')
      }
    });

    res.json(info);
  } catch (err) {
    console.error('reply send error', err);
    res.status(500).json({ error: String(err) });
  }
});

// FORWARD
router.post('/:mailboxId/:messageId/forward', async (req, res) => {
  const mailbox = await Mailbox.findById(req.params.mailboxId);
  if (!mailbox) return res.status(404).json({ error: 'Mailbox not found' });

  const m = await Message.findById(req.params.messageId);
  if (!m) return res.status(404).json({ error: 'Message not found' });

  const { to, text, html } = req.body;
  if (!to) return res.status(400).json({ error: 'to required' });

  const subject = m.subject?.startsWith('Fwd:') ? m.subject : `Fwd: ${m.subject || ''}`;

  try {
    const info = await sendMail(mailbox, {
      from: mailbox.email,
      to,
      subject,
      text: text || (`---------- Forwarded message ---------\nFrom: ${m.fromAddr}\nSubject: ${m.subject}\nDate: ${m.date}\n\n${m.textBody || ''}`),
      html: html || m.htmlBody || undefined
    });

    res.json(info);
  } catch (err) {
    console.error('forward send error', err);
    res.status(500).json({ error: String(err) });
  }
});

// minimal raw builder (kept from your original)
function buildRaw({ from, to, subject, text, html }) {
  const date = new Date().toUTCString();
  const boundary = "b1_" + Math.random().toString(36).slice(2);
  if (html) {
    return [
      `From: ${from}`,
      `To: ${Array.isArray(to) ? to.join(", ") : to}`,
      `Subject: ${subject || ""}`,
      `Date: ${date}`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=UTF-8",
      "",
      text || "",
      `--${boundary}`,
      "Content-Type: text/html; charset=UTF-8",
      "",
      html,
      `--${boundary}--`,
      ""
    ].join("\r\n");
  }
  return [
    `From: ${from}`,
    `To: ${Array.isArray(to) ? to.join(", ") : to}`,
    `Subject: ${subject || ""}`,
    `Date: ${date}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    text || "",
    ""
  ].join("\r\n");
}

module.exports = router;
