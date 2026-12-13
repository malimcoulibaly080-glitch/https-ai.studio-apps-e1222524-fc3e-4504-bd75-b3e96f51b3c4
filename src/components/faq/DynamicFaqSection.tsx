import React, { useState, useEffect, useCallback } from 'react';
import { HelpCircle, ChevronDown, RefreshCw, Send, AlertCircle } from 'lucide-react';
import type { FaqFilter, FaqItem } from '../../lib/faq';
import { apiFetch } from '../../lib/apiClient';

const FILTER_OPTIONS: { id: FaqFilter; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'client', label: 'Clients' },
  { id: 'livreur', label: 'Livreurs' },
  { id: 'tarifs', label: 'Tarifs' },
  { id: 'securite', label: 'Sécurité' },
];

const CATEGORY_LABELS: Record<FaqItem['category'], string> = {
  client: 'Client',
  livreur: 'Livreur',
  tarifs: 'Tarifs & Paiement',
  securite: 'Sécurité',
};

export const DynamicFaqSection: React.FC = () => {
  const [selectedFilter, setSelectedFilter] = useState<FaqFilter>('all');
  const [questionInput, setQuestionInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<FaqItem[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadFaqs = useCallback(
    async (filter: FaqFilter, customQuestion: string, refresh = false) => {
      setLoading(true);
      setErrorMsg(null);

      try {
        const params = new URLSearchParams();
        params.set('category', filter);
        if (customQuestion) params.set('q', customQuestion);
        if (refresh) params.set('refresh', '1');

        const res = await apiFetch(`/api/faq?${params.toString()}`);
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data?.success || !Array.isArray(data.items)) {
          setItems([]);
          setErrorMsg(
            data?.error || 'Impossible de charger les questions fréquentes pour le moment.'
          );
          return;
        }

        setItems(data.items as FaqItem[]);
        setOpenId((data.items[0] as FaqItem | undefined)?.id ?? null);
      } catch {
        setItems([]);
        setErrorMsg('Erreur réseau lors du chargement de la FAQ dynamique.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadFaqs(selectedFilter, activeQuery, false);
  }, [selectedFilter, activeQuery, loadFaqs]);

  const handleAskQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(questionInput.trim());
  };

  const handleFilterChange = (nextFilter: FaqFilter) => {
    setSelectedFilter(nextFilter);
  };

  return (
    <section
      aria-labelledby="bko-faq-heading"
      className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-orange-500/10 border border-orange-500/30 flex items-center justify-center shrink-0">
            <HelpCircle className="w-4 h-4 text-orange-400" />
          </div>
          <div>
            <h2 id="bko-faq-heading" className="text-sm font-bold text-white leading-tight">
              Questions Fréquentes — Guide Nouveaux Utilisateurs
            </h2>
            <p className="text-[11px] text-slate-400">
              Réponses actualisées pour démarrer vos expéditions ou livraisons à Bamako
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadFaqs(selectedFilter, activeQuery, true)}
          disabled={loading}
          aria-label="Actualiser les questions fréquentes"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-semibold text-slate-300 disabled:opacity-50 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-orange-400 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {/* Topic Filter Tabs */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer la FAQ par thème">
        {FILTER_OPTIONS.map((opt) => {
          const active = selectedFilter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleFilterChange(opt.id)}
              aria-pressed={active}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition border ${
                active
                  ? 'bg-orange-600 text-white border-orange-500'
                  : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Custom Question Search / Prompt */}
      <form onSubmit={handleAskQuestion} className="flex gap-2">
        <label htmlFor="bko-faq-query" className="sr-only">
          Poser une question sur BKO-Livraison
        </label>
        <input
          id="bko-faq-query"
          type="text"
          maxLength={180}
          value={questionInput}
          onChange={(e) => {
            const val = e.target.value;
            setQuestionInput(val);
            if (!val.trim() && activeQuery) {
              setActiveQuery('');
            }
          }}
          placeholder="Ex: Comment valider mon compte livreur ou suivre un colis ?"
          className="flex-1 min-w-0 px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder:text-slate-500 outline-hidden focus:border-orange-500"
        />
        <button
          type="submit"
          disabled={loading || !questionInput.trim()}
          aria-label="Rechercher une réponse"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-white border border-slate-700 transition shrink-0"
        >
          <Send className="w-3.5 h-3.5 text-orange-400" />
          <span className="hidden sm:inline">Demander</span>
        </button>
      </form>

      {/* Content Area: Loading / Error / Accordion List */}
      {loading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Chargement des questions fréquentes">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-11 rounded-xl bg-slate-950 border border-slate-800/80 animate-pulse"
            />
          ))}
        </div>
      ) : errorMsg ? (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-slate-950 border border-rose-500/30 text-xs text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadFaqs(selectedFilter, activeQuery, true)}
            className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white font-semibold text-[11px] shrink-0 transition"
          >
            Réessayer
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-slate-400 py-2">
          Aucune question disponible pour ce thème pour le moment.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const isOpen = openId === item.id;
            const panelId = `faq-panel-${item.id}`;
            return (
              <div
                key={item.id}
                className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden transition hover:border-slate-700"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpenId(isOpen ? null : item.id)}
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left"
                >
                  <div className="min-w-0">
                    <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-orange-400 mb-0.5">
                      {CATEGORY_LABELS[item.category] || 'Aide'}
                    </span>
                    <div className="text-xs font-semibold text-white leading-snug">
                      {item.question}
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                      isOpen ? 'rotate-180 text-orange-400' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div
                    id={panelId}
                    className="px-3.5 pb-3 pt-1 text-xs text-slate-300 leading-relaxed border-t border-slate-800/70"
                  >
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
