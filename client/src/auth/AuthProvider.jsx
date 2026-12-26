import { useEffect, useState } from "react";

import { AuthContext } from "./authContext.js";

import {
  loginUser,
  registerUser,
  logoutUser,
  getCurrentUser,
} from "../services/auth.api";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function restoreSession() {
      try {
        const currentUser = await getCurrentUser();

        if (!cancelled) {
          setUser(currentUser);
        }
      } catch (error) {
        if (!cancelled) {
          setUser(null);

          if (error.status !== 401) {
            setSessionError(
              "Unable to verify session. Please sign in again."
            );
          }
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    restoreSession();

    return () => {
      cancelled = true;
    };
  }, []);

  async function login(email, password) {
    const authenticatedUser = await loginUser(
      email,
      password
    );

    setUser(authenticatedUser);
    setSessionError("");

    return authenticatedUser;
  }

  async function register(name, email, password) {
    return registerUser(name, email, password);
  }

  async function logout() {
    await logoutUser();

    setUser(null);
    setSessionError("");
  }
  useEffect(() => {
  function handleSessionExpired() {
    setUser(null);
    setSessionError(
      "Your session has expired or been revoked. Please sign in again."
    );
  }

  window.addEventListener(
    "nexusflow:session-expired",
    handleSessionExpired
  );

  return () => {
    window.removeEventListener(
      "nexusflow:session-expired",
      handleSessionExpired
    );
  };
}, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionError,
        login,
        register,
        logout,
        isAuthenticated: Boolean(user),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}