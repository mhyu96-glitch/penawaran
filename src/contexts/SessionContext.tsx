import { createContext, useContext, useEffect, useState } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType>({ session: null, user: null, loading: true });

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    // Sudah ada sesi yang diketahui? Menandai ini mencegah safety timeout
    // mengakhiri loading sebelum getSession/onAuthStateChange sempat jalan.
    let sessionResolved = false;

    const applySession = (currentSession: Session | null) => {
      sessionResolved = true;

      setSession((prevSession) => {
        if (!prevSession && !currentSession) return null;
        if (prevSession && currentSession && prevSession.access_token === currentSession.access_token) {
          return prevSession;
        }
        return currentSession;
      });

      setUser((prevUser) => {
        const nextUser = currentSession?.user ?? null;
        if (!prevUser && !nextUser) return null;
        if (prevUser && nextUser && prevUser.id === nextUser.id && prevUser.email === nextUser.email) {
          return prevUser;
        }
        return nextUser;
      });

      setLoading(false);
    };

    // S8, Tahap 2 — dulu loading hanya berakhir bila onAuthStateChange
    // fire dalam 2 detik; di cold start / network lambat / refresh token
    // lambat, user dengan sesi valid bisa terlempar ke /login.
    // Kini: panggil getSession() dulu secara eksplisit supaya sesi yang
    // tersimpan dibaca sebelum ada keputusan redirect, dan safety timeout
    // diperpanjang ke 10 detik HANYA sebagai fallback anti-hang (bukan
    // lagi pemutus utama). Timeout hanya mematikan loading bila sesi
    // memang belum ter-resolve sama sekali.
    const safetyTimer = setTimeout(() => {
      if (isMounted && !sessionResolved) {
        setLoading(false);
      }
    }, 10000);

    supabase.auth.getSession().then(({ data: { session: initialSession } }) => {
      if (!isMounted) return;
      applySession(initialSession);
    }).catch(() => {
      // getSession gagal (mis. storage rusak): biarkan onAuthStateChange
      // / safety timeout yang memutuskan; jangan redirect buta.
    });

    // Use ONLY onAuthStateChange as the single source of truth for
    // perubahan sesi setelah load awal.
    // Stabilize object references so token refreshes do not cause components with useEffect([user]) to re-fetch in a loop.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      if (!isMounted) return;
      clearTimeout(safetyTimer);
      applySession(currentSession);
    });

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      subscription.unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ session, user, loading }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
