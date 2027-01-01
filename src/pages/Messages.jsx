import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Button from "../components/Button";
import { apiRequest, formatDateTime } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useApp } from "../context/useApp";

export default function Messages() {
  const { user, showToast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeId = searchParams.get("c");

  const [conversations, setConversations] = useState([]);
  const [messages, setMessages] = useState([]);
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const data = await apiRequest("/api/conversations");
      setConversations(data.conversations || []);
    } catch (err) {
      setError(err.message || "Could not load conversations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      await Promise.resolve();
      if (active) await loadConversations();
    }
    init();
    return () => {
      active = false;
    };
  }, [loadConversations]);

  useEffect(() => {
    if (!activeId || !user) return;
    let cancelled = false;

    async function loadMsgs() {
      try {
        const data = await apiRequest(`/api/conversations/${activeId}/messages`);
        if (cancelled) return;
        setMessages(data.messages || []);
        await apiRequest(`/api/conversations/${activeId}/read`, { method: "POST" }).catch(() => {});
        setConversations((prev) =>
          prev.map((c) => (c.id === activeId ? { ...c, unreadCount: 0 } : c))
        );
      } catch (err) {
        if (!cancelled) showToast(err.message || "Could not load messages.", "error");
      }
    }

    loadMsgs();

    // Realtime subscription for incoming messages
    const channel = supabase
      .channel(`messages:${activeId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${activeId}`,
        },
        (payload) => {
          setMessages((prev) =>
            prev.some((m) => m.id === payload.new.id) ? prev : [...prev, payload.new]
          );
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [activeId, user, showToast]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleSend(e) {
    e.preventDefault();
    if (!body.trim() || !activeId) return;
    try {
      setSending(true);
      const data = await apiRequest(`/api/conversations/${activeId}/messages`, {
        method: "POST",
        body: { body: body.trim() },
      });
      setMessages((prev) =>
        prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
      );
      setBody("");
    } catch (err) {
      showToast(err.message || "Message failed to send.", "error");
    } finally {
      setSending(false);
    }
  }

  const activeConv = conversations.find((c) => c.id === activeId);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Messages</h1>
          <p>Real-time chat with your assigned repair partner.</p>
        </div>
      </div>

      {error && <div className="rl-alert rl-alert-error">{error}</div>}

      <div className="rl-chat-shell">
        <div className="rl-chat-list">
          {loading ? (
            <div style={{ padding: 20, color: "var(--bark-soft)" }}>Loading threads...</div>
          ) : conversations.length === 0 ? (
            <div style={{ padding: 20, color: "var(--bark-soft)" }}>
              No conversations yet. A chat thread opens automatically when a quotation is accepted.
            </div>
          ) : (
            conversations.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`rl-chat-item ${activeId === c.id ? "active" : ""}`}
                onClick={() => setSearchParams({ c: c.id })}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <strong>{c.peer?.name || "Participant"}</strong>
                  {c.unreadCount > 0 && <span className="rl-unread-pill">{c.unreadCount}</span>}
                </div>
                <div className="row-sub">{c.itemName}</div>
                {c.lastMessage && (
                  <div className="rl-chat-preview">{c.lastMessage.body}</div>
                )}
              </button>
            ))
          )}
        </div>

        <div className="rl-chat-pane">
          {!activeId ? (
            <div className="empty-state" style={{ margin: 24 }}>
              <h3>Select a conversation</h3>
              <p>Choose a thread on the left to view messages and chat in real time.</p>
            </div>
          ) : (
            <>
              <div className="rl-chat-header">
                <strong>{activeConv?.peer?.name || "Conversation"}</strong>
                <span className="row-sub">{activeConv?.itemName}</span>
              </div>
              <div className="rl-chat-messages">
                {messages.length === 0 ? (
                  <div className="row-sub" style={{ textAlign: "center", marginTop: 24 }}>
                    No messages yet — say hello!
                  </div>
                ) : (
                  messages.map((m) => {
                    const mine = m.sender_id === user?.id;
                    return (
                      <div key={m.id} className={`rl-msg ${mine ? "mine" : "theirs"}`}>
                        <div className="rl-msg-body">{m.body}</div>
                        <div className="rl-msg-time">
                          {formatDateTime(m.created_at)}
                          {mine && m.read_at ? " · Read" : ""}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>
              <form className="rl-chat-input" onSubmit={handleSend}>
                <input
                  className="form-input"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write a message..."
                  maxLength={4000}
                />
                <Button type="submit" variant="primary" size="sm" disabled={sending || !body.trim()}>
                  Send
                </Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
