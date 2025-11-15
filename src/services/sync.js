// const { ImapFlow } = require("imapflow");
// const { simpleParser } = require("mailparser");
// const Folder = require("../models/Folder");
// const Message = require("../models/Message");
// const { getAccessToken } = require("../imap/googleAuth");
// const client = require("../imap/client");
// function toNum(v) { return typeof v === "bigint" ? Number(v) : Number(v || 0); }

// async function syncInbox(mailbox, { idle = false } = {}) {
//   const accessToken = await getAccessToken(mailbox._id.toString());

//   // const client = new ImapFlow({
//   //   host: "imap.gmail.com",
//   //   port: 993,
//   //   secure: true,
//   //   auth: { user: mailbox.email, accessToken }
//   // });

//   await client.connect();
//   console.log(`🔗 IMAP connected: ${mailbox.email}`);

//   // --- CAST uidValidity ---
//   const info = await client.mailboxOpen("INBOX");
//   await Folder.findOneAndUpdate(
//     { mailboxId: mailbox._id, path: "INBOX" },
//     { uidValidity: toNum(info.uidValidity) },
//     { upsert: true }
//   );

//   const folder = await Folder.findOne({ mailboxId: mailbox._id, path: "INBOX" });
//   // --- CAST lastUid before math ---
//   const fromUid = toNum(folder && folder.lastUid) + 1;
//   const range = `${fromUid}:*`;

//   for await (const msg of client.fetch(range, { uid: true, source: true, flags: true })) {
//     const uid = toNum(msg.uid);                // <-- ensure Number
//     const parsed = await simpleParser(msg.source);

//     await Message.findOneAndUpdate(
//       { mailboxId: mailbox._id, folderPath: "INBOX", uid },
//       {
//         msgId: parsed.messageId || undefined,
//         subject: parsed.subject || undefined,
//         fromAddr: parsed.from ? parsed.from.text : undefined,
//         toAddrs: parsed.to && parsed.to.value ? parsed.to.value.map(v => v.address) : [],
//         ccAddrs: parsed.cc && parsed.cc.value ? parsed.cc.value.map(v => v.address) : [],
//         bccAddrs: parsed.bcc && parsed.bcc.value ? parsed.bcc.value.map(v => v.address) : [],
//         date: parsed.date || undefined,
//         flags: Array.from(msg.flags || []),
//         snippet: (parsed.text || parsed.html || "").slice(0, 240),
//         textBody: parsed.text || undefined,
//         htmlBody: parsed.html || undefined,
//         hasAttachments: Array.isArray(parsed.attachments) && parsed.attachments.length > 0
//       },
//       { upsert: true, new: true }
//     );

//     await Folder.updateOne(
//       { mailboxId: mailbox._id, path: "INBOX" },
//       { lastUid: uid }                          // <-- save as Number
//     );
//   }

//   if (!idle) {
//     await client.logout();
//     return;
//   }

//   client.on("exists", async () => {
//     try {
//       const status = await client.status("INBOX", { uidNext: true });
//       // --- CAST uidNext ---
//       const uidNext = typeof status.uidNext === "bigint" ? Number(status.uidNext) : status.uidNext;
//       const latest = (uidNext || 1) - 1;

//       const iter = client.fetch({ uid: latest }, { uid: true, source: true, flags: true });
//       const n = await iter.next();
//       if (n.value && n.value.uid && n.value.source) {
//         const uid = toNum(n.value.uid);        // <-- ensure Number
//         const parsed = await simpleParser(n.value.source);

//         await Message.findOneAndUpdate(
//           { mailboxId: mailbox._id, folderPath: "INBOX", uid },
//           {
//             msgId: parsed.messageId,
//             subject: parsed.subject,
//             fromAddr: parsed.from ? parsed.from.text : undefined,
//             toAddrs: parsed.to && parsed.to.value ? parsed.to.value.map(v => v.address) : [],
//             date: parsed.date,
//             flags: Array.from(n.value.flags || []),
//             snippet: (parsed.text || parsed.html || "").slice(0, 240),
//             textBody: parsed.text,
//             htmlBody: parsed.html,
//             hasAttachments: Array.isArray(parsed.attachments) && parsed.attachments.length > 0
//           },
//           { upsert: true }
//         );

//         await Folder.updateOne({ mailboxId: mailbox._id, path: "INBOX" }, { lastUid: uid });
//       }
//     } catch (e) {
//       console.error("IDLE exists handler error", e);
//     }
//   });

//   while (true) {
//     await client.idle({ timeout: 20 * 60 * 1000 });
//   }
// }

// module.exports = { syncInbox };


// services/syncInbox.js
const { simpleParser } = require('mailparser');
const Folder = require('../models/Folder');
const Message = require('../models/Message');
// adapt this to how your client module is exported. It should expose getImapClient(mailbox)
const { getImapClient } = require('../imap/client'); // expects: async (mailbox) => ({ client, toNum, meta })
/**
 * Ensure numeric conversion for uid-like values
 */
function toNum(v) {
  return typeof v === 'bigint' ? Number(v) : Number(v || 0);
}

/**
 * Sync INBOX for a mailbox.
 * @param {Object} mailbox - mailbox document (must contain _id and email)
 * @param {Object} opts - { idle: boolean } - whether to enter IDLE mode after initial sync
 */
async function syncInbox(mailbox, { idle = false } = {}) {
  if (!mailbox) throw new Error('mailbox required');
  if (!mailbox._id) throw new Error('mailbox._id required');

  let imapWrapper;
  let client;
  try {
    // getImapClient handles provider specifics and returns a connected client
    // expected shape: { client: ImapFlowInstance, toNum: fn, meta: {...} }
    imapWrapper = await getImapClient(mailbox);
    client = imapWrapper.client;
  } catch (err) {
    console.error(`IMAP connect failed for ${mailbox.email}:`, err);
    throw err;
  }

  console.log(`🔗 IMAP connected: ${mailbox.email}`);

  try {
    // --- open INBOX and save uidValidity ---
    // Use mailboxOpen which returns info including uidValidity
    const info = await client.mailboxOpen('INBOX');
    const uidValidity = toNum(info.uidValidity);

    await Folder.findOneAndUpdate(
      { mailboxId: mailbox._id, path: 'INBOX' },
      { uidValidity },
      { upsert: true }
    );

    // load last known UID from DB (cast to Number)
    const folder = await Folder.findOne({ mailboxId: mailbox._id, path: 'INBOX' });
    const lastUidSaved = toNum(folder && folder.lastUid);
    const fromUid = (lastUidSaved || 0) + 1;
    const range = `${fromUid}:*`;

    // Fetch all messages from fromUid to latest
    // Use a mailbox lock while doing a fetch to avoid interference if other code touches the mailbox
    const lock = await client.getMailboxLock('INBOX');
    try {
      for await (const msg of client.fetch(range, { uid: true, source: true, flags: true })) {
        const uid = toNum(msg.uid);
        const parsed = await simpleParser(msg.source);

        await Message.findOneAndUpdate(
          { mailboxId: mailbox._id, folderPath: 'INBOX', uid },
          {
            msgId: parsed.messageId || undefined,
            subject: parsed.subject || undefined,
            fromAddr: parsed.from ? parsed.from.text : undefined,
            toAddrs: parsed.to && parsed.to.value ? parsed.to.value.map(v => v.address) : [],
            ccAddrs: parsed.cc && parsed.cc.value ? parsed.cc.value.map(v => v.address) : [],
            bccAddrs: parsed.bcc && parsed.bcc.value ? parsed.bcc.value.map(v => v.address) : [],
            date: parsed.date || undefined,
            flags: Array.from(msg.flags || []),
            snippet: (parsed.text || parsed.html || '').slice(0, 240),
            textBody: parsed.text || undefined,
            htmlBody: parsed.html || undefined,
            hasAttachments: Array.isArray(parsed.attachments) && parsed.attachments.length > 0
          },
          { upsert: true, new: true }
        );

        // update lastUid as Number
        await Folder.updateOne(
          { mailboxId: mailbox._id, path: 'INBOX' },
          { lastUid: uid }
        );
      }
    } finally {
      lock.release();
    }

    // If not idle, logout and finish
    if (!idle) {
      try {
        await client.logout();
      } catch (e) {
        // ignore logout errors
      }
      return;
    }

    // --- IDLE mode: listen for new messages and fetch them
    client.on('exists', async () => {
      try {
        const status = await client.status('INBOX', { uidNext: true });
        const uidNext = toNum(status.uidNext || 1);
        const latestUid = Math.max((uidNext || 1) - 1, 1);

        // fetch the latest message by UID
        const iter = client.fetch({ uid: latestUid }, { uid: true, source: true, flags: true });
        const item = await iter.next();
        if (item && item.value && item.value.uid && item.value.source) {
          const uid = toNum(item.value.uid);
          const parsed = await simpleParser(item.value.source);

          await Message.findOneAndUpdate(
            { mailboxId: mailbox._id, folderPath: 'INBOX', uid },
            {
              msgId: parsed.messageId || undefined,
              subject: parsed.subject || undefined,
              fromAddr: parsed.from ? parsed.from.text : undefined,
              toAddrs: parsed.to && parsed.to.value ? parsed.to.value.map(v => v.address) : [],
              ccAddrs: parsed.cc && parsed.cc.value ? parsed.cc.value.map(v => v.address) : [],
              bccAddrs: parsed.bcc && parsed.bcc.value ? parsed.bcc.value.map(v => v.address) : [],
              date: parsed.date || undefined,
              flags: Array.from(item.value.flags || []),
              snippet: (parsed.text || parsed.html || '').slice(0, 240),
              textBody: parsed.text || undefined,
              htmlBody: parsed.html || undefined,
              hasAttachments: Array.isArray(parsed.attachments) && parsed.attachments.length > 0
            },
            { upsert: true }
          );

          await Folder.updateOne({ mailboxId: mailbox._id, path: 'INBOX' }, { lastUid: uid });
        }
      } catch (e) {
        console.error('IDLE exists handler error', e);
      }
    });

    // keep the connection alive in an idle loop; reconnect on errors
    // simple loop: idle with a 20min timeout (like your original), reconnect on error and retry after delay
    while (true) {
      try {
        await client.idle({ timeout: 20 * 60 * 1000 });
      } catch (err) {
        console.error(`IMAP idle error for ${mailbox.email}:`, err);
        // try to reconnect with a small backoff
        try {
          await client.logout().catch(() => {});
        } catch (_) {}
        // attempt reconnect, if fails wait and retry
        let reconnected = false;
        for (let attempt = 1; attempt <= 5 && !reconnected; attempt++) {
          try {
            await new Promise(r => setTimeout(r, attempt * 2000)); // backoff
            await client.connect();
            reconnected = true;
            console.log(`Reconnected IMAP for ${mailbox.email} (attempt ${attempt})`);
          } catch (reErr) {
            console.error(`Reconnect attempt ${attempt} failed for ${mailbox.email}:`, reErr.message || reErr);
          }
        }
        if (!reconnected) {
          console.error(`Giving up reconnecting IMAP for ${mailbox.email} after retries`);
          try { await client.logout(); } catch (_) {}
          break;
        }
      }
    }
  } catch (err) {
    console.error(`Sync error for ${mailbox.email}:`, err);
    try { await client.logout(); } catch (_) {}
    throw err;
  }
}

module.exports = { syncInbox };
