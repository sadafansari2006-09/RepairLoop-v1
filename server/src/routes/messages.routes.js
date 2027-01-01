const express = require("express");
const { asyncHandler, AppError, isMissingRelationError } = require("../utils/errors");
const { validate } = require("../middleware/validate");
const { sendMessageSchema } = require("../validators/schemas");
const { createNotification } = require("../services/notificationService");
const { signImageUrl } = require("../services/storageService");

function createMessagesRouter({ requireAuth }) {
  const router = express.Router();

  const handleMigrationError = (err) => {
    if (isMissingRelationError(err)) {
      throw new AppError(
        503,
        "Messaging requires applying database migration 001_repairloop_schema.sql in Supabase.",
        "MIGRATION_REQUIRED"
      );
    }
    throw err;
  };

  // List current user's conversations with peer info, last message & unread count
  router.get(
    "/conversations",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { data: memberships, error } = await req.supabase
        .from("conversation_participants")
        .select("conversation_id, last_read_at")
        .eq("user_id", req.user.id);

      if (error) handleMigrationError(new AppError(500, error.message, error.code));
      if (!memberships || memberships.length === 0) {
        return res.json({ success: true, conversations: [] });
      }

      const convIds = memberships.map((m) => m.conversation_id);
      const readMap = Object.fromEntries(memberships.map((m) => [m.conversation_id, m.last_read_at]));

      const [{ data: convs }, { data: allParticipants }, { data: allMessages }] =
        await Promise.all([
          req.supabase.from("conversations").select("*").in("id", convIds),
          req.supabase
            .from("conversation_participants")
            .select("conversation_id, user_id")
            .in("conversation_id", convIds),
          req.supabase
            .from("messages")
            .select("*")
            .in("conversation_id", convIds)
            .order("created_at", { ascending: false }),
        ]);

      const peerIds = [
        ...new Set(
          (allParticipants || [])
            .filter((p) => p.user_id !== req.user.id)
            .map((p) => p.user_id)
        ),
      ];

      const requestIds = [...new Set((convs || []).map((c) => c.request_id).filter(Boolean))];
      const [{ data: peerProfiles }, { data: requests }] = await Promise.all([
        peerIds.length
          ? req.supabase
              .from("profiles")
              .select("id, name, shop_name, avatar_url, role")
              .in("id", peerIds)
          : { data: [] },
        requestIds.length
          ? req.supabase.from("repair_requests").select("id, item_id, status").in("id", requestIds)
          : { data: [] },
      ]);

      const itemIds = [...new Set((requests || []).map((r) => r.item_id).filter(Boolean))];
      const { data: items } = itemIds.length
        ? await req.supabase.from("items").select("id, item_name").in("id", itemIds)
        : { data: [] };

      const list = (
        await Promise.all(
          (convs || []).map(async (c) => {
            const peerLink = (allParticipants || []).find(
              (p) => p.conversation_id === c.id && p.user_id !== req.user.id
            );
            const peer = (peerProfiles || []).find((p) => p.id === peerLink?.user_id) || null;
            const convMsgs = (allMessages || []).filter((m) => m.conversation_id === c.id);
            const lastMessage = convMsgs[0] || null;
            const lastRead = readMap[c.id];
            const unreadCount = convMsgs.filter(
              (m) =>
                m.sender_id !== req.user.id &&
                (!lastRead || new Date(m.created_at) > new Date(lastRead))
            ).length;

            const reqRow = (requests || []).find((r) => r.id === c.request_id);
            const item = (items || []).find((i) => i.id === reqRow?.item_id);

            return {
              id: c.id,
              jobId: c.job_id,
              requestId: c.request_id,
              itemName: item?.item_name || "Repair conversation",
              peer: peer
                ? {
                    id: peer.id,
                    name: peer.shop_name || peer.name,
                    avatarUrl: peer.avatar_url
                      ? await signImageUrl(req.supabase, peer.avatar_url)
                      : null,
                    role: peer.role,
                  }
                : null,
              lastMessage,
              unreadCount,
              updatedAt: lastMessage?.created_at || c.updated_at || c.created_at,
            };
          })
        )
      ).sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

      res.json({ success: true, conversations: list });
    })
  );

  // Get or create conversation for an authorized repair job
  router.post(
    "/conversations/for-job/:jobId",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { jobId } = req.params;
      const { data: job } = await req.supabase
        .from("repair_jobs")
        .select("*")
        .eq("id", jobId)
        .maybeSingle();

      if (!job) throw new AppError(404, "Repair job not found.", "NOT_FOUND");
      if (job.owner_id !== req.user.id && job.repairer_id !== req.user.id) {
        throw new AppError(403, "Not authorized to access this conversation.", "FORBIDDEN");
      }

      let { data: conv, error } = await req.supabase
        .from("conversations")
        .select("*")
        .eq("job_id", jobId)
        .maybeSingle();

      if (error) handleMigrationError(new AppError(500, error.message, error.code));

      if (!conv) {
        const { data: created, error: createErr } = await req.supabase
          .from("conversations")
          .insert([{ job_id: jobId, request_id: job.request_id }])
          .select()
          .single();
        if (createErr) handleMigrationError(new AppError(500, createErr.message, createErr.code));
        conv = created;

        await req.supabase.from("conversation_participants").upsert(
          [
            { conversation_id: conv.id, user_id: job.owner_id },
            { conversation_id: conv.id, user_id: job.repairer_id },
          ],
          { onConflict: "conversation_id,user_id" }
        );
      }

      res.json({ success: true, conversation: conv });
    })
  );

  // Messages in a conversation (authorized participants only)
  router.get(
    "/conversations/:id/messages",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: member, error: mErr } = await req.supabase
        .from("conversation_participants")
        .select("conversation_id")
        .eq("conversation_id", id)
        .eq("user_id", req.user.id)
        .maybeSingle();

      if (mErr) handleMigrationError(new AppError(500, mErr.message, mErr.code));
      if (!member) {
        throw new AppError(403, "Not authorized to access this conversation.", "FORBIDDEN");
      }

      const { data: messages, error } = await req.supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", id)
        .order("created_at", { ascending: true })
        .limit(200);

      if (error) throw new AppError(500, "Failed to load messages.", "DB_ERROR");

      res.json({ success: true, messages: messages || [] });
    })
  );

  // Send a message (authorized participants only)
  router.post(
    "/conversations/:id/messages",
    requireAuth,
    validate(sendMessageSchema),
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { data: participants, error: pErr } = await req.supabase
        .from("conversation_participants")
        .select("user_id")
        .eq("conversation_id", id);

      if (pErr) handleMigrationError(new AppError(500, pErr.message, pErr.code));
      const isParticipant = (participants || []).some((p) => p.user_id === req.user.id);
      if (!isParticipant) {
        throw new AppError(403, "Not authorized to send messages in this conversation.", "FORBIDDEN");
      }

      const { data: msg, error } = await req.supabase
        .from("messages")
        .insert([
          {
            conversation_id: id,
            sender_id: req.user.id,
            body: req.body.body,
          },
        ])
        .select()
        .single();

      if (error) throw new AppError(500, "Failed to send message.", "DB_ERROR");

      await req.supabase
        .from("conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", id);

      const recipient = (participants || []).find((p) => p.user_id !== req.user.id);
      if (recipient) {
        await createNotification(req.supabase, {
          userId: recipient.user_id,
          type: "new_message",
          title: `New message from ${req.user.name}`,
          body: req.body.body.slice(0, 120),
          link: req.user.role === "repairer" ? `/messages?c=${id}` : `/repairer/messages?c=${id}`,
          metadata: { conversationId: id, messageId: msg.id },
        });
      }

      res.status(201).json({ success: true, message: msg });
    })
  );

  // Mark conversation as read
  router.post(
    "/conversations/:id/read",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const now = new Date().toISOString();
      const { error } = await req.supabase
        .from("conversation_participants")
        .update({ last_read_at: now })
        .eq("conversation_id", id)
        .eq("user_id", req.user.id);

      if (error) handleMigrationError(new AppError(500, error.message, error.code));

      await req.supabase
        .from("messages")
        .update({ read_at: now })
        .eq("conversation_id", id)
        .neq("sender_id", req.user.id)
        .is("read_at", null);

      res.json({ success: true });
    })
  );

  return router;
}

module.exports = { createMessagesRouter };
