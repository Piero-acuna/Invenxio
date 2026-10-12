import { useState, useEffect, Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';

const routes = {
  '#/terminos': lazy(() => import('./TerminosCondiciones')),
  '#/terminos-condiciones': lazy(() => import('./TerminosCondiciones')),
  '#/devoluciones': lazy(() => import('./PoliticasDevoluciones')),
  '#/cambios-y-devoluciones': lazy(() => import('./PoliticasDevoluciones')),
  '#/libro-reclamaciones': lazy(() => import('./LibroReclamaciones')),
  '#/libro-de-reclamaciones': lazy(() => import('./LibroReclamaciones')),
};

function PageLoader() {
  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="text-center">
        <div className="inline-flex items-center justify-center w-12 h-12 bg-amber-500/10 border border-amber-500/20 rounded-xl mb-4">
          <Loader2 size={24} className="text-amber-500 animate-spin" />
        </div>
        <p className="text-sm text-slate-400">Cargando información legal…</p>
      </div>
    </div>
  );
}

function renderLegalPage(hash) {
  const cleanHash = (hash || '').split('?')[0].replace(/\/+$/, '');
  const PageComponent = routes[cleanHash];

  if (!PageComponent) {
    return null;
  }

  return (
    <Suspense fallback={<PageLoader />}>
      <PageComponent />
    </Suspense>
  );
}

export function useLegalRoute() {
  const [currentHash, setCurrentHash] = useState(() =>
    typeof window !== 'undefined' ? window.location.hash : ''
  );

  useEffect(() => {
    const handleHashChange = () => {
      setCurrentHash(window.location.hash);
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  return renderLegalPage(currentHash);
}

export default function LegalRouter() {
  return useLegalRoute();
}
