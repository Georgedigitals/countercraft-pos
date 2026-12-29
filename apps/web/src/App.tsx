import { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthPage } from './pages/AuthPage';
import { AppShell } from './pages/AppShell';
import { StyleGuidePage } from './pages/StyleGuidePage';
import { Button } from './components/ui';
import { usePwaUpdate } from './lib/usePwaUpdate';

function RootRouter() {
  const { user } = useAuth();
  const pwaUpdate = usePwaUpdate();
  const [showStyleGuide, setShowStyleGuide] = useState(
    () => window.location.pathname === '/style-guide',
  );

  if (showStyleGuide) {
    return (
      <div>
        <div
          style={{
            padding: 'var(--space-2) var(--space-4)',
            backgroundColor: 'var(--color-highlight)',
            borderBottom: '1.5px solid var(--color-highlight-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span className="pos-field__label">Phase 1 Living Style Guide</span>
          <Button variant="secondary" onClick={() => setShowStyleGuide(false)}>
            Back to App
          </Button>
        </div>
        <StyleGuidePage />
      </div>
    );
  }

  if (!user) {
    return <AuthPage onOpenStyleGuide={() => setShowStyleGuide(true)} />;
  }

  return (
    <AppShell
      onOpenStyleGuide={() => setShowStyleGuide(true)}
      updateAvailable={pwaUpdate.updateAvailable}
      applyUpdate={pwaUpdate.applyUpdate}
    />
  );
}

export function App() {
  return (
    <AuthProvider>
      <RootRouter />
    </AuthProvider>
  );
}
