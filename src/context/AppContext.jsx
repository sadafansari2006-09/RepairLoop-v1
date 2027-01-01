import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { AppContext } from "./useApp";

export function AppProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [toasts, setToasts] = useState([]);

  const showToast = useCallback((message, type = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const fetchProfile = useCallback(async (userId) => {
    if (!userId) {
      setProfile(null);
      return null;
    }
    const { data, error } = await supabase
      .from("profiles")
      .select("id, name, email, role, phone, location, shop_name, specialty, avatar_url, rating, member_since")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      console.error("Failed to fetch profile:", error.message);
      setProfile(null);
      return null;
    }
    setProfile(data || null);
    return data || null;
  }, []);

  useEffect(() => {
    let mounted = true;

    async function init() {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession();

        if (!mounted) return;
        setSession(initialSession);
        if (initialSession?.user) {
          await fetchProfile(initialSession.user.id);
        }
      } catch (err) {
        console.error("Auth initialization error:", err);
      } finally {
        if (mounted) setAuthLoading(false);
      }
    }

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (nextSession?.user) {
        await fetchProfile(nextSession.user.id);
      } else {
        setProfile(null);
      }
      setAuthLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const role = profile?.role
    ? profile.role === "repairer"
      ? "repairer"
      : "customer"
    : session?.user
    ? "customer"
    : null;

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    localStorage.removeItem("rl_role");
    setSession(null);
    setProfile(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (session?.user?.id) {
      return fetchProfile(session.user.id);
    }
    return null;
  }, [session, fetchProfile]);

  const value = {
    session,
    user: session?.user || null,
    profile,
    role,
    authLoading,
    logout,
    refreshProfile,
    toasts,
    showToast,
    dismissToast,
  };

  return (
    <AppContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="rl-toast-container" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`rl-toast rl-toast-${t.type}`} role="status">
              <span>{t.message}</span>
              <button
                type="button"
                className="rl-toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(t.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </AppContext.Provider>
  );
}
