import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  Plus,
  RotateCcw,
  Terminal,
  Trash2,
} from 'lucide-react';
import subnettingPySource from '../subnetting.py?raw';
import testSubnettingPySource from '../test_subnetting.py?raw';
import {
  calculateFlsm,
  calculateVlsm,
  resultToCsv,
  type SubnettingResult,
  type VlsmRequirement,
} from './utils/subnetting';

type Mode = 'FLSM' | 'VLSM';
type FlsmCriterion = 'nb_sous_reseaux' | 'min_hotes';

interface Preset {
  id: string;
  label: string;
  mode: Mode;
  cidr: string;
  flsmCriterion?: FlsmCriterion;
  flsmValue?: number;
  passerelle?: boolean;
  vlsmNeeds?: Array<{ nom: string; utilisateurs: number }>;
}

const PRESETS: Preset[] = [
  {
    id: 'cas1',
    label: 'Cas 1 : /24 en 4 sous-réseaux',
    mode: 'FLSM',
    cidr: '192.168.10.0/24',
    flsmCriterion: 'nb_sous_reseaux',
    flsmValue: 4,
  },
  {
    id: 'non-pow2',
    label: 'FLSM : 3 sous-réseaux (non 2^n)',
    mode: 'FLSM',
    cidr: '192.168.10.0/24',
    flsmCriterion: 'nb_sous_reseaux',
    flsmValue: 3,
  },
  {
    id: 'cas2',
    label: 'Cas 2 : VLSM A=50, B=25, C=10, D=2',
    mode: 'VLSM',
    cidr: '192.168.10.0/24',
    passerelle: false,
    vlsmNeeds: [
      { nom: 'A', utilisateurs: 50 },
      { nom: 'B', utilisateurs: 25 },
      { nom: 'C', utilisateurs: 10 },
      { nom: 'D', utilisateurs: 2 },
    ],
  },
  {
    id: 'cas3',
    label: 'Cas 3 : Dépassement (120, 120, 30)',
    mode: 'VLSM',
    cidr: '192.168.10.0/24',
    passerelle: false,
    vlsmNeeds: [
      { nom: 'LAN 1', utilisateurs: 120 },
      { nom: 'LAN 2', utilisateurs: 120 },
      { nom: 'LAN 3', utilisateurs: 30 },
    ],
  },
];

const BLOCK_PALETTE = [
  { bg: 'bg-sky-600', border: 'border-sky-700', text: 'text-white', dot: 'bg-sky-600' },
  { bg: 'bg-indigo-600', border: 'border-indigo-700', text: 'text-white', dot: 'bg-indigo-600' },
  { bg: 'bg-teal-600', border: 'border-teal-700', text: 'text-white', dot: 'bg-teal-600' },
  { bg: 'bg-amber-500', border: 'border-amber-600', text: 'text-slate-950', dot: 'bg-amber-500' },
  { bg: 'bg-cyan-600', border: 'border-cyan-700', text: 'text-white', dot: 'bg-cyan-600' },
  { bg: 'bg-violet-600', border: 'border-violet-700', text: 'text-white', dot: 'bg-violet-600' },
  { bg: 'bg-emerald-600', border: 'border-emerald-700', text: 'text-white', dot: 'bg-emerald-600' },
  { bg: 'bg-rose-600', border: 'border-rose-700', text: 'text-white', dot: 'bg-rose-600' },
];

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [mode, setMode] = useState<Mode>('VLSM');
  const [cidr, setCidr] = useState('192.168.10.0/24');
  const [flsmCriterion, setFlsmCriterion] = useState<FlsmCriterion>('nb_sous_reseaux');
  const [flsmValueInput, setFlsmValueInput] = useState('4');
  const [passerelle, setPasserelle] = useState(false);
  const [vlsmRows, setVlsmRows] = useState<Array<{ id: string; nom: string; utilisateurs: string }>>([
    { id: '1', nom: 'Comptabilité', utilisateurs: '50' },
    { id: '2', nom: 'RH', utilisateurs: '25' },
    { id: '3', nom: 'Direct', utilisateurs: '10' },
    { id: '4', nom: 'Liaison', utilisateurs: '2' },
  ]);

  const [selectedBlockIndex, setSelectedBlockIndex] = useState<number | null>(null);
  const [activeCodeTab, setActiveCodeTab] = useState<'subnetting' | 'tests'>('subnetting');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const applyPreset = (preset: Preset) => {
    setMode(preset.mode);
    setCidr(preset.cidr);
    setSelectedBlockIndex(null);
    if (preset.mode === 'FLSM') {
      setFlsmCriterion(preset.flsmCriterion ?? 'nb_sous_reseaux');
      setFlsmValueInput(String(preset.flsmValue ?? 4));
    } else if (preset.vlsmNeeds) {
      setPasserelle(Boolean(preset.passerelle));
      setVlsmRows(
        preset.vlsmNeeds.map((item, idx) => ({
          id: `${preset.id}-${idx}-${Date.now()}`,
          nom: item.nom,
          utilisateurs: String(item.utilisateurs),
        }))
      );
    }
  };

  const addVlsmRow = () => {
    setVlsmRows((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}-${prev.length + 1}`,
        nom: `Sous-réseau ${prev.length + 1}`,
        utilisateurs: '10',
      },
    ]);
  };

  const removeVlsmRow = (id: string) => {
    setVlsmRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const updateVlsmRow = (id: string, field: 'nom' | 'utilisateurs', value: string) => {
    setVlsmRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const resetForm = () => {
    applyPreset(PRESETS[2]);
  };

  const computation = useMemo<{ result: SubnettingResult | null; error: string | null }>(() => {
    try {
      if (mode === 'FLSM') {
        const parsedVal = Number(flsmValueInput.trim());
        if (!flsmValueInput.trim() || !Number.isInteger(parsedVal)) {
          throw new Error('Veuillez saisir un nombre entier valide.');
        }
        const res =
          flsmCriterion === 'nb_sous_reseaux'
            ? calculateFlsm(cidr, { nbSousReseaux: parsedVal })
            : calculateFlsm(cidr, { minHotes: parsedVal });
        return { result: res, error: null };
      }

      const requirements: VlsmRequirement[] = vlsmRows.map((row, idx) => {
        const parsedUsers = Number(row.utilisateurs.trim());
        if (!row.utilisateurs.trim() || !Number.isInteger(parsedUsers)) {
          throw new Error(
            `Nombre d'utilisateurs invalide pour '${row.nom || `Sous-réseau ${idx + 1}`}' : un entier >= 1 est attendu.`
          );
        }
        return {
          id: row.id,
          nom: row.nom,
          utilisateurs: parsedUsers,
          ordreOrigine: idx + 1,
        };
      });
      const res = calculateVlsm(cidr, requirements, passerelle);
      return { result: res, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : 'Erreur de calcul inconnue.',
      };
    }
  }, [mode, cidr, flsmCriterion, flsmValueInput, vlsmRows, passerelle]);

  const cliCommand = useMemo(() => {
    const cleanCidr = cidr.trim() || '192.168.10.0/24';
    if (mode === 'FLSM') {
      const flag = flsmCriterion === 'nb_sous_reseaux' ? '--nombre' : '--hotes';
      const val = flsmValueInput.trim() || '4';
      return `python3 subnetting.py --reseau ${cleanCidr} ${flag} ${val}`;
    }
    const besoinsArg = vlsmRows
      .map((r, i) => `${(r.nom || `SR${i + 1}`).trim()}=${r.utilisateurs.trim() || '1'}`)
      .join(',');
    const gwFlag = passerelle ? ' --passerelle' : '';
    return `python3 subnetting.py --reseau ${cleanCidr} --besoins "${besoinsArg}"${gwFlag}`;
  }, [mode, cidr, flsmCriterion, flsmValueInput, vlsmRows, passerelle]);

  const { result, error } = computation;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1320px] mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          <a
            href="#calculateur"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Labo Sous-Réseaux IPv4
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#calculateur"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Calculateur
            </a>
            <a
              href="#carte-adressage"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Carte d&apos;adressage
            </a>
            <a
              href="#explication"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Explication
            </a>
            <a
              href="#programme-python"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Programme Python
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() =>
                downloadTextFile('subnetting.py', subnettingPySource, 'text/x-python;charset=utf-8')
              }
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Télécharger subnetting.py</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1320px] w-full mx-auto px-6 py-8 space-y-10">
        {/* Intro & Presets */}
        <section id="calculateur" className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <p className="text-xs font-medium text-slate-500">
                IPv4 · Taille égale (FLSM) · Tailles variables (VLSM) · Python 3 stdlib
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Résolution pas à pas des exercices de sous-réseaux
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-sky-300 hover:text-sky-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Two-Zone Sandbox: Control Deck (Left) + Results Stage (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Control Deck */}
            <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">Paramètres d&apos;entrée</h2>
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Réinitialiser</span>
                </button>
              </div>

              {/* Mode Selector */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMode('FLSM');
                    setSelectedBlockIndex(null);
                  }}
                  className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    mode === 'FLSM'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mode 1 : Taille égale
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('VLSM');
                    setSelectedBlockIndex(null);
                  }}
                  className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    mode === 'VLSM'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mode 2 : VLSM
                </button>
              </div>

              {/* CIDR Input */}
              <div className="space-y-1.5">
                <label htmlFor="cidr-input" className="block text-sm font-medium text-slate-700">
                  Réseau IPv4 en notation CIDR
                </label>
                <input
                  id="cidr-input"
                  type="text"
                  value={cidr}
                  onChange={(e) => setCidr(e.target.value)}
                  placeholder="192.168.10.0/24"
                  className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                />
              </div>

              {mode === 'FLSM' ? (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <span className="block text-sm font-medium text-slate-700">
                      Critère de découpage
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setFlsmCriterion('nb_sous_reseaux')}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          flsmCriterion === 'nb_sous_reseaux'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Nb sous-réseaux
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlsmCriterion('min_hotes')}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          flsmCriterion === 'min_hotes'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Hôtes minimum
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="flsm-val" className="block text-sm font-medium text-slate-700">
                      {flsmCriterion === 'nb_sous_reseaux'
                        ? 'Nombre de sous-réseaux souhaité'
                        : 'Nombre minimum d’hôtes par sous-réseau'}
                    </label>
                    <input
                      id="flsm-val"
                      type="number"
                      min={1}
                      step={1}
                      value={flsmValueInput}
                      onChange={(e) => setFlsmValueInput(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={passerelle}
                      onChange={(e) => setPasserelle(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <span className="text-sm text-slate-700">
                      Inclure une passerelle (+1 adresse par sous-réseau)
                    </span>
                  </label>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-slate-700">
                        Besoins par sous-réseau ({vlsmRows.length})
                      </span>
                      <button
                        type="button"
                        onClick={addVlsmRow}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Ajouter</span>
                      </button>
                    </div>

                    <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                      {vlsmRows.map((row, idx) => (
                        <div key={row.id} className="flex items-center gap-2">
                          <input
                            type="text"
                            aria-label={`Nom du sous-réseau ${idx + 1}`}
                            value={row.nom}
                            onChange={(e) => updateVlsmRow(row.id, 'nom', e.target.value)}
                            placeholder={`Sous-réseau ${idx + 1}`}
                            className="flex-1 min-w-0 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                          />
                          <input
                            type="number"
                            min={1}
                            step={1}
                            aria-label={`Utilisateurs pour ${row.nom || `Sous-réseau ${idx + 1}`}`}
                            value={row.utilisateurs}
                            onChange={(e) => updateVlsmRow(row.id, 'utilisateurs', e.target.value)}
                            className="w-24 px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-600"
                          />
                          <button
                            type="button"
                            onClick={() => removeVlsmRow(row.id)}
                            disabled={vlsmRows.length <= 1}
                            aria-label={`Supprimer ${row.nom}`}
                            className="p-2 text-slate-400 hover:text-rose-600 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Equivalent CLI Command */}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                    <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Commande CLI Python équivalente</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy('cli', cliCommand)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:text-sky-800 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedId === 'cli' ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copié</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copier</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3 text-xs font-mono bg-slate-900 text-slate-100 rounded-lg overflow-x-auto leading-relaxed">
                  {cliCommand}
                </pre>
              </div>
            </aside>

            {/* Main Interactive Results Stage */}
            <div className="lg:col-span-8 space-y-6">
              {error ? (
                <div
                  role="alert"
                  className="bg-rose-50 border border-rose-200 rounded-xl p-6 flex items-start gap-4"
                >
                  <AlertTriangle
                    className="w-5 h-5 text-rose-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1.5">
                    <h2 className="text-base font-semibold text-rose-950">
                      Erreur de validation ou de capacité
                    </h2>
                    <p className="text-sm text-rose-800 leading-relaxed">{error}</p>
                  </div>
                </div>
              ) : result ? (
                <>
                  {/* Non-power-of-2 notice for FLSM */}
                  {result.mode === 'FLSM' && !result.parametres.estPuissanceDe2 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-start gap-3">
                      <AlertTriangle
                        className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <p className="text-sm text-amber-900">
                        <strong className="font-semibold">Avertissement :</strong>{' '}
                        {result.parametres.nbSousReseauxDemandes} n&apos;est pas une puissance de 2.{' '}
                        <span className="font-mono tabular-nums font-medium">
                          2^{result.parametres.bitsEmpruntes} = {result.parametres.nbSousReseauxCrees}
                        </span>{' '}
                        sous-réseaux sont créés et{' '}
                        <span className="font-mono tabular-nums font-medium">
                          {result.parametres.nbSousReseauxInutilises}
                        </span>{' '}
                        restent inutilisés.
                      </p>
                    </div>
                  )}

                  {/* Structured a), b), c) Summary */}
                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
                      <div>
                        <p className="text-xs font-medium text-slate-500">
                          {result.mode === 'FLSM'
                            ? 'Découpage à taille égale (FLSM)'
                            : 'Découpage à tailles variables (VLSM)'}{' '}
                          · Réseau initial {result.reseauInitial.cidr} ({result.reseauInitial.adressesTotales} adresses)
                        </p>
                        <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
                          Résultats structurés
                        </h2>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            downloadTextFile(
                              `subnetting_${result.mode.toLowerCase()}.json`,
                              JSON.stringify(result, null, 2),
                              'application/json;charset=utf-8'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Exporter JSON</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadTextFile(
                              `subnetting_${result.mode.toLowerCase()}.csv`,
                              resultToCsv(result),
                              'text/csv;charset=utf-8'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Exporter CSV</span>
                        </button>
                      </div>
                    </div>

                    {result.mode === 'FLSM' ? (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="p-4 bg-slate-50 rounded-lg space-y-1">
                          <span className="text-xs font-medium text-slate-500">a) Nouveau masque</span>
                          <p className="text-base font-semibold font-mono tabular-nums text-slate-900">
                            {result.aMasque.decimal} ({result.aMasque.cidr})
                          </p>
                        </div>
                        <div className="p-4 bg-slate-50 rounded-lg space-y-1">
                          <span className="text-xs font-medium text-slate-500">
                            b) Hôtes utilisables / sous-réseau
                          </span>
                          <p className="text-base font-semibold font-mono tabular-nums text-slate-900">
                            {result.bHotes.utilisablesParSousReseau} hôtes ({result.bHotes.formule})
                          </p>
                        </div>
                        <div className="p-4 bg-slate-50 rounded-lg space-y-1">
                          <span className="text-xs font-medium text-slate-500">
                            Occupation de l&apos;espace
                          </span>
                          <p className="text-base font-semibold font-mono tabular-nums text-slate-900">
                            {result.resume.adressesAllouees}/{result.resume.adressesTotales} (
                            {result.resume.tauxUtilisationPct} %)
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="p-4 bg-slate-50 rounded-lg space-y-1">
                          <span className="text-xs font-medium text-slate-500">a) Masques attribués</span>
                          <p className="text-sm font-mono tabular-nums text-slate-900 leading-relaxed">
                            {result.aMasques.map((m) => `${m.nom} ${m.cidr}`).join(' · ')}
                          </p>
                        </div>
                        <div className="p-4 bg-slate-50 rounded-lg space-y-1">
                          <span className="text-xs font-medium text-slate-500">
                            b) Capacité totale hôtes
                          </span>
                          <p className="text-base font-semibold font-mono tabular-nums text-slate-900">
                            {result.bHotes.reduce((s, h) => s + h.hotesDisponibles, 0)} disponibles
                            <span className="text-xs font-normal text-slate-500 ml-1.5">
                              ({result.bHotes.reduce((s, h) => s + h.hotesInutilises, 0)} inutilisés)
                            </span>
                          </p>
                        </div>
                        <div className="p-4 bg-slate-50 rounded-lg space-y-1">
                          <span className="text-xs font-medium text-slate-500">
                            Occupation de l&apos;espace
                          </span>
                          <p className="text-base font-semibold font-mono tabular-nums text-slate-900">
                            {result.resume.adressesAllouees}/{result.resume.adressesTotales} (
                            {result.resume.tauxUtilisationPct} %)
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Proportional Visual Address Space Map */}
                    <div id="carte-adressage" className="space-y-3 pt-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-slate-800">
                          Carte proportionnelle de l&apos;espace d&apos;adressage ({result.reseauInitial.cidr})
                        </h3>
                        <span className="text-xs text-slate-500">
                          Cliquez sur un bloc pour inspecter sa plage
                        </span>
                      </div>

                      <div className="w-full h-12 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 flex">
                        {result.mode === 'FLSM' ? (
                          result.cSousReseaux.map((sr, i) => {
                            const widthPct = (sr.tailleBloc / result.reseauInitial.adressesTotales) * 100;
                            const palette = BLOCK_PALETTE[i % BLOCK_PALETTE.length];
                            const isUnused = sr.statut === 'Inutilisé';
                            const isSelected = selectedBlockIndex === i;
                            return (
                              <button
                                key={sr.cidr}
                                type="button"
                                onClick={() => setSelectedBlockIndex(isSelected ? null : i)}
                                style={{ width: `${widthPct}%` }}
                                title={`${sr.cidr} (${sr.tailleBloc} adresses)`}
                                className={`h-full flex items-center justify-center px-1 text-xs font-mono tabular-nums transition-opacity cursor-pointer border-r last:border-r-0 ${
                                  isUnused
                                    ? 'bg-slate-200 text-slate-600 border-slate-300'
                                    : `${palette.bg} ${palette.text} ${palette.border}`
                                } ${isSelected ? 'ring-2 ring-inset ring-slate-950' : 'hover:opacity-90'}`}
                              >
                                {widthPct >= 10 && <span className="truncate">#{sr.index}</span>}
                              </button>
                            );
                          })
                        ) : (
                          <>
                            {[...result.cSousReseaux]
                              .sort((a, b) => a.debutInt - b.debutInt)
                              .map((sr, i) => {
                                const widthPct =
                                  (sr.tailleBloc / result.reseauInitial.adressesTotales) * 100;
                                const palette = BLOCK_PALETTE[i % BLOCK_PALETTE.length];
                                const isSelected = selectedBlockIndex === sr.ordreOrigine;
                                return (
                                  <button
                                    key={sr.cidr}
                                    type="button"
                                    onClick={() =>
                                      setSelectedBlockIndex(isSelected ? null : sr.ordreOrigine)
                                    }
                                    style={{ width: `${widthPct}%` }}
                                    title={`${sr.nom} : ${sr.cidr} (${sr.tailleBloc} adresses)`}
                                    className={`h-full flex items-center justify-center px-1.5 text-xs font-medium transition-opacity cursor-pointer border-r border-white/25 ${palette.bg} ${palette.text} ${
                                      isSelected ? 'ring-2 ring-inset ring-slate-950' : 'hover:opacity-90'
                                    }`}
                                  >
                                    {widthPct >= 7 && <span className="truncate">{sr.nom}</span>}
                                  </button>
                                );
                              })}
                            {result.resume.adressesLibres > 0 && (
                              <div
                                style={{
                                  width: `${
                                    (result.resume.adressesLibres /
                                      result.reseauInitial.adressesTotales) *
                                    100
                                  }%`,
                                }}
                                title={`Libre : ${result.resume.adressesLibres} adresses`}
                                className="h-full flex items-center justify-center px-2 text-xs font-mono text-slate-600 bg-slate-100"
                              >
                                <span className="truncate">
                                  Libre ({result.resume.adressesLibres})
                                </span>
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {selectedBlockIndex !== null && (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono tabular-nums text-slate-700 flex flex-wrap items-center justify-between gap-2">
                          {result.mode === 'FLSM' ? (
                            (() => {
                              const sr = result.cSousReseaux[selectedBlockIndex];
                              if (!sr) return null;
                              return (
                                <>
                                  <span>
                                    Sous-réseau #{sr.index} : <strong>{sr.cidr}</strong> ({sr.statut})
                                  </span>
                                  <span>
                                    Plage utilisable : {sr.premiereUtilisable} → {sr.derniereUtilisable} ·
                                    Broadcast : {sr.broadcast}
                                  </span>
                                </>
                              );
                            })()
                          ) : (
                            (() => {
                              const sr = result.cSousReseaux.find(
                                (x) => x.ordreOrigine === selectedBlockIndex
                              );
                              if (!sr) return null;
                              return (
                                <>
                                  <span>
                                    <strong>{sr.nom}</strong> : {sr.cidr} ({sr.tailleBloc} adresses)
                                  </span>
                                  <span>
                                    Plage utilisable : {sr.premiereUtilisable} → {sr.derniereUtilisable} ·
                                    Broadcast : {sr.broadcast}
                                  </span>
                                </>
                              );
                            })()
                          )}
                        </div>
                      )}
                    </div>

                    {/* c) Aligned Table */}
                    <div className="space-y-2">
                      <h3 className="text-sm font-semibold text-slate-800">
                        c) Tableau d&apos;adressage complet
                      </h3>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        {result.mode === 'FLSM' ? (
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                                <th className="py-2.5 px-3 whitespace-nowrap">#</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Réseau / CIDR</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Adresse réseau</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">1re utilisable</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Dernière utilisable</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Broadcast</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Masque</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Statut</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                              {result.cSousReseaux.map((sr) => (
                                <tr
                                  key={sr.cidr}
                                  className={
                                    sr.statut === 'Inutilisé'
                                      ? 'bg-slate-50/70 text-slate-400'
                                      : 'hover:bg-slate-50 text-slate-800'
                                  }
                                >
                                  <td className="py-2.5 px-3">{sr.index}</td>
                                  <td className="py-2.5 px-3 font-semibold text-sky-700">
                                    {sr.cidr}
                                  </td>
                                  <td className="py-2.5 px-3">{sr.adresseReseau}</td>
                                  <td className="py-2.5 px-3">{sr.premiereUtilisable}</td>
                                  <td className="py-2.5 px-3">{sr.derniereUtilisable}</td>
                                  <td className="py-2.5 px-3">{sr.broadcast}</td>
                                  <td className="py-2.5 px-3">{sr.masque}</td>
                                  <td className="py-2.5 px-3 font-sans">{sr.statut}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : (
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                                <th className="py-2.5 px-3 whitespace-nowrap">Nom</th>
                                <th className="py-2.5 px-3 whitespace-nowrap text-right">Dem.</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Réseau / CIDR</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Masque</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">1re utilisable</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Dernière utilisable</th>
                                <th className="py-2.5 px-3 whitespace-nowrap">Broadcast</th>
                                <th className="py-2.5 px-3 whitespace-nowrap text-right">Disp.</th>
                                <th className="py-2.5 px-3 whitespace-nowrap text-right">Inut.</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-slate-800">
                              {result.cSousReseaux.map((sr) => (
                                <tr key={sr.cidr} className="hover:bg-slate-50">
                                  <td className="py-2.5 px-3 font-sans font-semibold text-slate-900">
                                    {sr.nom}
                                  </td>
                                  <td className="py-2.5 px-3 text-right">
                                    {sr.effectifAvecPasserelle}
                                  </td>
                                  <td className="py-2.5 px-3 font-semibold text-sky-700">
                                    {sr.cidr}
                                  </td>
                                  <td className="py-2.5 px-3">{sr.masque}</td>
                                  <td className="py-2.5 px-3">{sr.premiereUtilisable}</td>
                                  <td className="py-2.5 px-3">{sr.derniereUtilisable}</td>
                                  <td className="py-2.5 px-3">{sr.broadcast}</td>
                                  <td className="py-2.5 px-3 text-right">{sr.hotesDisponibles}</td>
                                  <td className="py-2.5 px-3 text-right text-slate-500">
                                    {sr.hotesInutilises}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* Pedagogical Explanation & Summary */}
                  <section
                    id="explication"
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                  >
                    <h2 className="text-base font-semibold text-slate-900">
                      Explication détaillée du calcul
                    </h2>
                    <ol className="space-y-2 text-sm text-slate-700 leading-relaxed">
                      {result.explication.map((step, idx) => (
                        <li key={idx} className="p-3 bg-slate-50 rounded-lg font-mono text-xs sm:text-[13px]">
                          {step}
                        </li>
                      ))}
                    </ol>

                    <div className="pt-3 border-t border-slate-100 text-sm text-slate-700 space-y-1">
                      <p>
                        <strong className="font-semibold text-slate-900">Résumé :</strong>{' '}
                        Taux d&apos;utilisation de{' '}
                        <span className="font-mono tabular-nums font-medium">
                          {result.resume.adressesAllouees}/{result.resume.adressesTotales}
                        </span>{' '}
                        adresses ({result.resume.tauxUtilisationPct} %).
                      </p>
                      {result.mode === 'VLSM' && (
                        <p>
                          <strong className="font-semibold text-slate-900">
                            Plage libre restante :
                          </strong>{' '}
                          {result.resume.plagesLibres.length === 0 ? (
                            <span>Aucune adresse libre (100 % alloué).</span>
                          ) : (
                            <span className="font-mono tabular-nums text-xs sm:text-sm">
                              {result.resume.plagesLibres
                                .map(
                                  (p) =>
                                    `${p.debut} - ${p.fin} (${p.nbAdresses} adresses · blocs ${p.blocsCidr.join(', ')})`
                                )
                                .join(' ; ')}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  </section>
                </>
              ) : null}
            </div>
          </div>
        </section>

        {/* Local Python 3 Program & Unit Tests Section */}
        <section
          id="programme-python"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-slate-900">
                <FileCode2 className="w-5 h-5 text-sky-600" aria-hidden="true" />
                <h2 className="text-lg font-semibold">
                  Programme local Python 3 (bibliothèque standard uniquement)
                </h2>
              </div>
              <p className="text-sm text-slate-600">
                Exécutez <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">python3 subnetting.py</code> pour le menu interactif ou <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">python3 -m unittest -v test_subnetting.py</code> pour lancer les 12 tests.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setActiveCodeTab('subnetting')}
                  className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeCodeTab === 'subnetting'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  subnetting.py
                </button>
                <button
                  type="button"
                  onClick={() => setActiveCodeTab('tests')}
                  className={`px-3 py-1.5 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeCodeTab === 'tests'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  test_subnetting.py
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    'py-code',
                    activeCodeTab === 'subnetting' ? subnettingPySource : testSubnettingPySource
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedId === 'py-code' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span>Copié</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copier</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    activeCodeTab === 'subnetting' ? 'subnetting.py' : 'test_subnetting.py',
                    activeCodeTab === 'subnetting' ? subnettingPySource : testSubnettingPySource,
                    'text/x-python;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Télécharger</span>
              </button>
            </div>
          </div>

          <pre className="p-4 text-xs font-mono bg-slate-950 text-slate-100 rounded-lg overflow-x-auto max-h-[460px] leading-relaxed">
            {activeCodeTab === 'subnetting' ? subnettingPySource : testSubnettingPySource}
          </pre>
        </section>
      </main>
    </div>
  );
}
