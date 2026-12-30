import { useState, useMemo, useRef } from 'react';
import DOMPurify from 'dompurify';
import {
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
  Download,
  Upload,
  Check,
  CloudUpload,
  Layers,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { auth, saveCloudSvgAsset } from '../lib/firebase';
import type { InstitutionSettings } from '../../shared/types';

interface SvgLayerStudioProps {
  institution: InstitutionSettings;
  onInstitutionUpdated: (next: InstitutionSettings) => void;
}

interface ParsedLayer {
  id: string;
  label: string;
  visible: boolean;
  html: string;
  fill: string;
}

interface TextItem {
  index: number;
  label: string;
  value: string;
}

const TEMPLATES: Array<{ id: string; name: string; category: 'crest' | 'seal' | 'border' | 'badge'; svg: string }> = [
  {
    id: 'official-crest',
    name: 'University Shield Crest',
    category: 'crest',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <g id="shield-outer" data-label="Outer Shield">
    <path d="M120 16L204 46V116C204 170 167 208 120 226C73 208 36 170 36 116V46L120 16Z" fill="#0B1F3A" stroke="#1D5B9E" stroke-width="4"/>
  </g>
  <g id="shield-inner" data-label="Inner Border">
    <path d="M120 30L190 55V116C190 160 159 192 120 208C81 192 50 160 50 116V55L120 30Z" fill="none" stroke="#DCE8F6" stroke-width="2.5"/>
  </g>
  <g id="book-emblem" data-label="Academic Book Emblem">
    <path d="M74 96C90 88 106 88 120 98C134 88 150 88 166 96V146C150 138 134 138 120 148C106 138 90 138 74 146V96Z" fill="none" stroke="#FFFFFF" stroke-width="4.5" stroke-linejoin="round"/>
    <line x1="120" y1="98" x2="120" y2="148" stroke="#FFFFFF" stroke-width="3.5"/>
  </g>
  <g id="crest-star" data-label="Integrity Star">
    <circle cx="120" cy="68" r="10" fill="#1D5B9E"/>
    <circle cx="120" cy="68" r="4" fill="#FFFFFF"/>
  </g>
  <g id="crest-title" data-label="Title Text">
    <text x="120" y="176" text-anchor="middle" fill="#FFFFFF" font-family="Georgia, serif" font-size="22" font-weight="700">BMS</text>
    <text x="120" y="194" text-anchor="middle" fill="#BFDBFE" font-family="sans-serif" font-size="9" letter-spacing="1.5">EST. 1946</text>
  </g>
</svg>`,
  },
  {
    id: 'coe-seal',
    name: 'COE Examination Seal',
    category: 'seal',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <g id="outer-ring" data-label="Outer Seal Ring">
    <circle cx="120" cy="120" r="104" fill="#FFFFFF" stroke="#0B1F3A" stroke-width="8"/>
  </g>
  <g id="inner-ring" data-label="Inner Accent Ring">
    <circle cx="120" cy="120" r="88" fill="none" stroke="#1D5B9E" stroke-width="3" stroke-dasharray="6 4"/>
    <circle cx="120" cy="120" r="64" fill="#0B1F3A"/>
  </g>
  <g id="center-mark" data-label="Checkmark Emblem">
    <path d="M98 122L113 137L144 104" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <g id="seal-text" data-label="Seal Copy">
    <text x="120" y="49" text-anchor="middle" fill="#0B1F3A" font-family="sans-serif" font-size="11" font-weight="700" letter-spacing="1.5">VERIFIED OFFICIAL</text>
    <text x="120" y="200" text-anchor="middle" fill="#0B1F3A" font-family="sans-serif" font-size="10" font-weight="700" letter-spacing="1.2">COE AUTHORITY</text>
  </g>
</svg>`,
  },
  {
    id: 'honor-badge',
    name: 'Merit & Transcript Ribbon',
    category: 'badge',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <g id="ribbon-tails" data-label="Ribbon Tails">
    <polygon points="82,135 60,218 96,198 112,222 120,148" fill="#1D5B9E"/>
    <polygon points="158,135 180,218 144,198 128,222 120,148" fill="#0B1F3A"/>
  </g>
  <g id="medal-disc" data-label="Medal Disc">
    <circle cx="120" cy="98" r="66" fill="#0B1F3A" stroke="#1D5B9E" stroke-width="5"/>
  </g>
  <g id="medal-inner" data-label="Inner Circle">
    <circle cx="120" cy="98" r="50" fill="none" stroke="#FFFFFF" stroke-width="2"/>
  </g>
  <g id="medal-text" data-label="Banner Text">
    <text x="120" y="96" text-anchor="middle" fill="#FFFFFF" font-family="Georgia, serif" font-size="22" font-weight="700">VERIFIED</text>
    <text x="120" y="118" text-anchor="middle" fill="#BFDBFE" font-family="sans-serif" font-size="10" letter-spacing="2">TRANSCRIPT</text>
  </g>
</svg>`,
  },
];

function parseSvgToState(rawSvg: string): { viewBox: string; layers: ParsedLayer[]; texts: TextItem[] } {
  const safe = DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
  });
  const parser = new DOMParser();
  const doc = parser.parseFromString(safe, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    return { viewBox: '0 0 240 240', layers: [], texts: [] };
  }
  const viewBox = svgEl.getAttribute('viewBox') || '0 0 240 240';
  const groups = Array.from(svgEl.children).filter((el) => el.tagName.toLowerCase() === 'g');

  const layers: ParsedLayer[] =
    groups.length > 0
      ? groups.map((g, i) => {
          const shape = g.querySelector('path, circle, rect, polygon, line');
          const rawFill = shape?.getAttribute('fill') || shape?.getAttribute('stroke') || '#0B1F3A';
          const fill = rawFill.startsWith('#') ? rawFill : '#0B1F3A';
          return {
            id: g.getAttribute('id') || `layer-${i + 1}`,
            label: g.getAttribute('data-label') || g.getAttribute('id') || `Layer ${i + 1}`,
            visible: g.getAttribute('visibility') !== 'hidden',
            html: g.innerHTML,
            fill,
          };
        })
      : [
          {
            id: 'root-layer',
            label: 'Imported Artwork',
            visible: true,
            html: svgEl.innerHTML,
            fill: '#0B1F3A',
          },
        ];

  const allTexts = Array.from(svgEl.querySelectorAll('text')).map((t, index) => ({
    index,
    label: `Text ${index + 1}`,
    value: t.textContent || '',
  }));

  return { viewBox, layers, texts: allTexts };
}

export function SvgLayerStudio({ institution, onInstitutionUpdated }: SvgLayerStudioProps) {
  const [selectedTemplate, setSelectedTemplate] = useState(TEMPLATES[0].id);
  const [assetTitle, setAssetTitle] = useState('BMS Official Crest');
  const [viewBox, setViewBox] = useState(() => parseSvgToState(TEMPLATES[0].svg).viewBox);
  const [layers, setLayers] = useState<ParsedLayer[]>(() => parseSvgToState(TEMPLATES[0].svg).layers);
  const [texts, setTexts] = useState<TextItem[]>(() => parseSvgToState(TEMPLATES[0].svg).texts);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const composedSvg = useMemo(() => {
    const parser = new DOMParser();
    const inner = layers
      .filter((l) => l.visible)
      .map((l) => `<g id="${l.id}" data-label="${l.label}">${l.html}</g>`)
      .join('\n');
    const doc = parser.parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${inner}</svg>`,
      'image/svg+xml'
    );
    const textNodes = Array.from(doc.querySelectorAll('text'));
    texts.forEach((t) => {
      if (textNodes[t.index]) {
        textNodes[t.index].textContent = t.value;
      }
    });
    const serializer = new XMLSerializer();
    return DOMPurify.sanitize(serializer.serializeToString(doc.documentElement), {
      USE_PROFILES: { svg: true, svgFilters: true },
    });
  }, [layers, texts, viewBox]);

  const loadTemplate = (tplId: string) => {
    const tpl = TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setSelectedTemplate(tplId);
    setAssetTitle(tpl.name);
    const parsed = parseSvgToState(tpl.svg);
    setViewBox(parsed.viewBox);
    setLayers(parsed.layers);
    setTexts(parsed.texts);
    setStatus('');
    setError('');
  };

  const toggleLayer = (idx: number) => {
    setLayers((prev) => prev.map((l, i) => (i === idx ? { ...l, visible: !l.visible } : l)));
  };

  const moveLayer = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= layers.length) return;
    setLayers((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const recolorLayer = (idx: number, newColor: string) => {
    setLayers((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const oldColor = l.fill;
        const updatedHtml = oldColor
          ? l.html.split(oldColor).join(newColor)
          : l.html;
        return { ...l, fill: newColor, html: updatedHtml };
      })
    );
  };

  const handleImportSvg = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      if (!content.includes('<svg')) {
        setError('Please upload a valid .svg file.');
        return;
      }
      const parsed = parseSvgToState(content);
      if (parsed.layers.length === 0) {
        setError('No renderable SVG layers found.');
        return;
      }
      setViewBox(parsed.viewBox);
      setLayers(parsed.layers);
      setTexts(parsed.texts);
      setAssetTitle(file.name.replace(/\.svg$/i, ''));
      setStatus('Imported and sanitized SVG file.');
      setError('');
    };
    reader.readAsText(file);
  };

  const handleExport = () => {
    const blob = new Blob([composedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${assetTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'bms-emblem'}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatus('Exported clean layered .svg file.');
  };

  const handleApplyToInstitution = async () => {
    setError('');
    setStatus('');
    try {
      const res = await apiRequest<{ institution: InstitutionSettings }>('/api/admin/institution', {
        method: 'PUT',
        body: JSON.stringify({
          name: institution.name,
          activeCrestSvg: composedSvg,
        }),
      });
      onInstitutionUpdated(res.institution);
      setStatus('Applied as active institution crest across portals.');
    } catch (err: any) {
      setError(err?.message || 'Unable to apply crest.');
    }
  };

  const handleSaveToFirestore = async () => {
    setError('');
    setStatus('');
    if (!auth.currentUser) {
      setError('Sign in with Google (Firebase Auth) to save assets to your cloud library.');
      return;
    }
    try {
      await saveCloudSvgAsset({
        id: `svg-${Date.now()}`,
        title: assetTitle,
        category: 'crest',
        svgContent: composedSvg,
      });
      setStatus('Saved layered SVG asset to Firebase Firestore.');
    } catch (err: any) {
      setError(err?.message || 'Cloud save failed.');
    }
  };

  const handleOptionalAiDraft = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setError('');
    setStatus('');
    try {
      const res = await apiRequest<{ svg: string }>('/api/svg-studio/ai-suggest', {
        method: 'POST',
        body: JSON.stringify({ prompt: aiPrompt }),
      });
      const parsed = parseSvgToState(res.svg);
      setViewBox(parsed.viewBox);
      setLayers(parsed.layers);
      setTexts(parsed.texts);
      setStatus('Generated & sanitized editable SVG draft.');
    } catch (err: any) {
      setError(err?.message || 'AI draft unavailable; use the built-in free templates above.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0B1F3A]">Editable Layered SVG Studio</h2>
          <p className="text-sm text-[#55657A]">
            Customize university crests, examination seals, and transcript emblems with zero paid API key required. All markup is sanitized via DOMPurify before rendering.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".svg,image/svg+xml"
            className="hidden"
            onChange={handleImportSvg}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0B1F3A] bg-white border border-[#DDE3EC] rounded-md hover:bg-[#F4F6F9] cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Import SVG
          </button>
          <button
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export .svg
          </button>
        </div>
      </div>

      {status && (
        <div className="px-4 py-2.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md">
          {status}
        </div>
      )}
      {error && (
        <div className="px-4 py-2.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      )}

      {/* Template Picker */}
      <div className="flex flex-wrap items-center gap-2">
        {TEMPLATES.map((t) => (
          <button
            key={t.id}
            onClick={() => loadTemplate(t.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
              selectedTemplate === t.id
                ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                : 'bg-white text-[#0B1F3A] border-[#DDE3EC] hover:border-[#1D5B9E]'
            }`}
          >
            {t.name}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Canvas */}
        <div className="lg:col-span-6 bg-white border border-[#DDE3EC] rounded-lg p-6 flex flex-col items-center justify-between gap-6">
          <div className="w-full flex items-center justify-between">
            <input
              type="text"
              value={assetTitle}
              onChange={(e) => setAssetTitle(e.target.value)}
              aria-label="Emblem title"
              className="text-sm font-semibold text-[#0B1F3A] bg-transparent border-b border-transparent focus:border-[#1D5B9E] focus:outline-none"
            />
            <span className="text-xs text-[#55657A] font-mono">
              {layers.filter((l) => l.visible).length}/{layers.length} layers visible
            </span>
          </div>

          <div
            className="w-64 h-64 sm:w-72 sm:h-72 flex items-center justify-center rounded-lg border border-dashed border-[#CBD5E1] bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:14px_14px] p-6"
            dangerouslySetInnerHTML={{ __html: composedSvg }}
          />

          <div className="w-full flex flex-wrap gap-2 justify-center">
            <button
              onClick={handleApplyToInstitution}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D5B9E] rounded-md hover:bg-[#164A82] cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              Apply as Portal Crest
            </button>
            <button
              onClick={handleSaveToFirestore}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0B1F3A] bg-[#F4F6F9] border border-[#DDE3EC] rounded-md hover:bg-[#EBF2FA] cursor-pointer"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              Save to Cloud
            </button>
          </div>
        </div>

        {/* Layers & Live Text Controls */}
        <div className="lg:col-span-6 space-y-5">
          <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
            <h3 className="text-sm font-semibold text-[#0B1F3A] flex items-center gap-2 mb-3">
              <Layers className="w-4 h-4 text-[#1D5B9E]" />
              Layers (toggle, reorder, recolor)
            </h3>
            <div className="divide-y divide-[#EEF2F6]">
              {layers.map((layer, idx) => (
                <div key={layer.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      onClick={() => toggleLayer(idx)}
                      aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.label}`}
                      className="p-1.5 text-[#55657A] hover:text-[#0B1F3A] rounded-sm hover:bg-[#F4F6F9] cursor-pointer"
                    >
                      {layer.visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4 opacity-50" />}
                    </button>
                    <span className={`text-sm truncate ${layer.visible ? 'text-[#0B1F3A] font-medium' : 'text-[#55657A] line-through'}`}>
                      {layer.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="color"
                      value={layer.fill}
                      onChange={(e) => recolorLayer(idx, e.target.value)}
                      aria-label={`Color for ${layer.label}`}
                      className="w-7 h-7 rounded border border-[#DDE3EC] cursor-pointer bg-white p-0.5"
                    />
                    <button
                      onClick={() => moveLayer(idx, -1)}
                      disabled={idx === 0}
                      aria-label={`Move ${layer.label} backward`}
                      className="p-1.5 text-[#55657A] hover:text-[#0B1F3A] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => moveLayer(idx, 1)}
                      disabled={idx === layers.length - 1}
                      aria-label={`Move ${layer.label} forward`}
                      className="p-1.5 text-[#55657A] hover:text-[#0B1F3A] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {texts.length > 0 && (
            <div className="bg-white border border-[#DDE3EC] rounded-lg p-5">
              <h3 className="text-sm font-semibold text-[#0B1F3A] mb-3">Live Text Copy</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {texts.map((t, i) => (
                  <div key={t.index}>
                    <label htmlFor={`svg-text-${i}`} className="block text-xs text-[#55657A] mb-1">
                      {t.label}
                    </label>
                    <input
                      id={`svg-text-${i}`}
                      type="text"
                      value={t.value}
                      onChange={(e) =>
                        setTexts((prev) =>
                          prev.map((item) => (item.index === t.index ? { ...item, value: e.target.value } : item))
                        )
                      }
                      className="w-full px-3 py-2 text-sm border border-[#DDE3EC] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D5B9E]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Optional free-tier Gemini helper (works gracefully when unconfigured) */}
          <div className="bg-[#F4F6F9] border border-[#DDE3EC] rounded-lg p-4">
            <p className="text-xs font-semibold text-[#0B1F3A] mb-1">Optional Text-to-SVG Draft</p>
            <p className="text-xs text-[#55657A] mb-2.5">
              Runs only if a free-tier <span className="font-mono">GEMINI_API_KEY</span> is set in Secrets. No paid billing required for any studio tool above.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="e.g. Minimal laurel seal in navy and gold"
                className="flex-1 px-3 py-1.5 text-xs bg-white border border-[#DDE3EC] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D5B9E]"
              />
              <button
                onClick={handleOptionalAiDraft}
                disabled={aiLoading}
                className="px-3 py-1.5 text-xs font-medium text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {aiLoading ? 'Drafting...' : 'Draft'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
