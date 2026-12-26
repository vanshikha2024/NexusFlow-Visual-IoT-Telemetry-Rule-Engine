import { LoaderCircle } from "lucide-react";

import Dashboard from "./dashboard/Dashboard";

import { AuthProvider } from "./auth/AuthProvider.jsx";
import { useAuth } from "./auth/useAuth";
import AuthPage from "./auth/AuthPage";

import "./App.css";

function AppContent() {
  const { loading, isAuthenticated } = useAuth();

  if (loading) {
    return (
      <div className="nf-auth-loading">
        <LoaderCircle
          size={32}
          className="nf-auth-spinner"
        />

        <span>Loading NexusFlow...</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AuthPage />;
  }

  return <Dashboard />;
}

function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;