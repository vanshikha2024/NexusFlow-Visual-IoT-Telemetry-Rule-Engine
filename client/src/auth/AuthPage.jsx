import { useState } from "react";

import {
  Workflow,
  ShieldCheck,
  Mail,
  Lock,
  User,
  Eye,
  EyeOff,
  LoaderCircle,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";

import { useAuth } from "./useAuth";
import "./AuthPage.css";

export default function AuthPage() {
  const { login, register, sessionError } = useAuth();

  const [isSignup, setIsSignup] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] =
    useState("");

  const [showPassword, setShowPassword] =
    useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(sessionError || "");
  const [success, setSuccess] = useState("");

  function switchMode() {
    setIsSignup(previous => !previous);
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setError("");
    setSuccess("");
  }

  async function handleSubmit(event) {
    event.preventDefault();

    setError("");
    setSuccess("");

    if (isSignup) {
      if (name.trim().length < 2) {
        setError("Please enter a valid name.");
        return;
      }

      if (
        password.length < 12 ||
        new TextEncoder().encode(password).length > 72
      ) {
        setError(
          "Password must contain at least 12 characters and no more than 72 UTF-8 bytes."
        );
        return;
      }

      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setSubmitting(true);

    try {
      if (isSignup) {
        await register(name.trim(), email.trim(), password);

        setIsSignup(false);
        setName("");
        setPassword("");
        setConfirmPassword("");
        setShowPassword(false);

        setSuccess(
          "Account created successfully. Awaiting administrator approval."
        );
      } else {
        await login(email.trim(), password);
      }
    } catch (requestError) {
      setError(
        requestError.message || "Something went wrong."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="nf-auth-page">
      <header className="nf-auth-brand">
        <Workflow size={30} />
        <h1>
          Nexus<span>Flow</span>
        </h1>
      </header>

      <section className="nf-auth-card">
        <div className="nf-auth-heading">
          <div className="nf-auth-symbol">
            <ShieldCheck size={30} />
          </div>

          <h2>
            {isSignup ? "Create your account" : "Welcome back"}
          </h2>

          <p>
            {isSignup
              ? "Request access to the NexusFlow workspace"
              : "Sign in to your NexusFlow workspace"}
          </p>
        </div>

        {sessionError && !error && (
          <div className="nf-auth-error" role="alert">
            <AlertCircle size={18} />
            <span>{sessionError}</span>
          </div>
        )}

        {error && (
          <div className="nf-auth-error">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        {error && (
          <div className="nf-auth-error" role="alert">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="nf-auth-success" role="status">
            <CheckCircle2 size={18} />
            <span>{success}</span>
          </div>
        )}

        <form
          className="nf-auth-form"
          onSubmit={handleSubmit}
        >
          {isSignup && (
            <label className="nf-auth-field">
              <span>Full name</span>

              <div className="nf-auth-input">
                <User size={18} />

                <input
                  type="text"
                  value={name}
                  onChange={event =>
                    setName(event.target.value)
                  }
                  placeholder="Enter your name"
                  autoComplete="name"
                  maxLength={100}
                  required
                />
              </div>
            </label>
          )}

          <label className="nf-auth-field">
            <span>Email address</span>

            <div className="nf-auth-input">
              <Mail size={18} />

              <input
                type="email"
                value={email}
                onChange={event =>
                  setEmail(event.target.value)
                }
                placeholder="Enter your email"
                autoComplete="email"
                maxLength={254}
                required
              />
            </div>
          </label>

          <label className="nf-auth-field">
            <span>Password</span>

            <div className="nf-auth-input">
              <Lock size={18} />

              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={event =>
                  setPassword(event.target.value)
                }
                placeholder="Enter your password"
                autoComplete={
                  isSignup
                    ? "new-password"
                    : "current-password"
                }
                required
              />

              <button
                type="button"
                className="nf-auth-eye"
                aria-label={
                  showPassword
                    ? "Hide password"
                    : "Show password"
                }
                onClick={() =>
                  setShowPassword(previous => !previous)
                }
              >
                {showPassword ? (
                  <EyeOff size={18} />
                ) : (
                  <Eye size={18} />
                )}
              </button>
            </div>

            {isSignup && (
              <small>Minimum 12 characters</small>
            )}
          </label>

          {isSignup && (
            <label className="nf-auth-field">
              <span>Confirm password</span>

              <div className="nf-auth-input">
                <Lock size={18} />

                <input
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={event =>
                    setConfirmPassword(event.target.value)
                  }
                  placeholder="Confirm your password"
                  autoComplete="new-password"
                  required
                />
              </div>
            </label>
          )}

          <button
            type="submit"
            className="nf-auth-submit"
            disabled={submitting}
          >
            {submitting && (
              <LoaderCircle
                size={18}
                className="nf-auth-spinner"
              />
            )}

            {submitting
              ? "Please wait..."
              : isSignup
                ? "Create account"
                : "Sign in"}
          </button>
        </form>

        <div className="nf-auth-switch">
          <span>
            {isSignup
              ? "Already have an account?"
              : "Don't have an account?"}
          </span>

          <button
            type="button"
            onClick={switchMode}
            disabled={submitting}
          >
            {isSignup ? "Sign in" : "Sign up"}
          </button>
        </div>
      </section>

      <footer className="nf-auth-footer">
        NexusFlow · IoT Telemetry & Rule Engine
      </footer>
    </main>
  );
}