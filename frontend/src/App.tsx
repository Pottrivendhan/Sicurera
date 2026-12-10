import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { VaultProvider, useVault } from './contexts/VaultContext';
import { DashboardLayout } from './components/DashboardLayout';
import { LandingPage } from './pages/LandingPage';
import { RegisterPage } from './pages/RegisterPage';
import { LoginPage } from './pages/LoginPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { VaultUnlockPage } from './pages/VaultUnlockPage';
import { DashboardOverviewPage } from './pages/DashboardOverviewPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { PasswordManagerPage } from './pages/PasswordManagerPage';
import { PersonalInfoPage } from './pages/PersonalInfoPage';
import { SecureNotesPage } from './pages/SecureNotesPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { RecentPage } from './pages/RecentPage';
import { TrashPage } from './pages/TrashPage';
import { SettingsPage } from './pages/SettingsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B1020] flex items-center justify-center text-slate-400 text-sm">
        Checking session...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function RequireUnlockedVault({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { isUnlocked } = useVault();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B1020] flex items-center justify-center text-slate-400 text-sm">
        Loading vault...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!isUnlocked) {
    return <Navigate to="/vault-unlock" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider>
          <VaultProvider>
            <BrowserRouter>
            <Routes>
              {/* Public Routes */}
              <Route path="/" element={<LandingPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />

              {/* Authenticated Vault Unlock */}
              <Route
                path="/vault-unlock"
                element={
                  <RequireAuth>
                    <VaultUnlockPage />
                  </RequireAuth>
                }
              />

              {/* Authenticated + Unlocked Dashboard Routes */}
              <Route
                element={
                  <RequireUnlockedVault>
                    <DashboardLayout />
                  </RequireUnlockedVault>
                }
              >
                <Route path="/dashboard" element={<DashboardOverviewPage />} />
                <Route path="/documents" element={<DocumentsPage />} />
                <Route path="/folders/:folderId" element={<DocumentsPage />} />
                <Route path="/passwords" element={<PasswordManagerPage />} />
                <Route path="/passwords/new" element={<PasswordManagerPage />} />
                <Route path="/passwords/:id/edit" element={<PasswordManagerPage />} />
                <Route path="/personal-info" element={<PersonalInfoPage />} />
                <Route path="/notes" element={<SecureNotesPage />} />
                <Route path="/favorites" element={<FavoritesPage />} />
                <Route path="/recent" element={<RecentPage />} />
                <Route path="/trash" element={<TrashPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/profile" element={<SettingsPage />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
          </VaultProvider>
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
