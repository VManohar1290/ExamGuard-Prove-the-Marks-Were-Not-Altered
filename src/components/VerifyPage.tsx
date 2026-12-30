import { useState, useEffect } from 'react';
import { ShieldCheck, ShieldAlert, AlertTriangle, ArrowLeft, Search } from 'lucide-react';
import type { VerificationResult } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { BmsCrest } from './BmsCrest';

interface VerifyPageProps {
  initialId?: string;
  institutionName: string;
  activeCrestSvg?: string;
  onBack: () => void;
}

export function VerifyPage({ initialId = '', institutionName, activeCrestSvg, onBack }: VerifyPageProps) {
  const [marksheetId, setMarksheetId] = useState(initialId || '');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<VerificationResult | null>(null);

  const runVerify = async (targetId: string) => {
    const clean = targetId.trim();
    if (!clean) return;
    setLoading(true);
    setResult(null);
    try {
      const data = await apiRequest<VerificationResult>(`/api/verify/${encodeURIComponent(clean)}`);
      setResult(data);
    } catch (err: any) {
      if (err?.data && typeof err.data === 'object' && 'publicationStatus' in err.data) {
        setResult(err.data as VerificationResult);
      } else {
        setResult({
          valid: false,
          marksheetId: clean,
          signatureValid: false,
          hashMatchesRecord: false,
          publicationStatus: 'not_found',
          message: err?.message || 'Unable to verify this marksheet ID.',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialId) {
      void runVerify(initialId);
    }
  }, [initialId]);

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col">
      <header className="bg-white border-b border-[#DDE3EC]">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <BmsCrest customSvg={activeCrestSvg} className="w-8 h-8" />
            <span className="font-semibold text-[#0B1F3A] whitespace-nowrap">{institutionName}</span>
          </div>
          <button
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-medium text-[#1D5B9E] hover:text-[#0B1F3A] cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-6 py-12">
        <div className="mb-8">
          <h1 className="font-serif text-3xl font-semibold text-[#0B1F3A] heading-balance mb-2">
            Official Marksheet Verification
          </h1>
          <p className="text-sm text-[#55657A]">
            Confirm whether a marksheet identifier matches a signed publication record without exposing private student grades or personal details.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runVerify(marksheetId);
          }}
          className="bg-white border border-[#DDE3EC] rounded-lg p-6 mb-6"
        >
          <label htmlFor="verify-ms-id" className="block text-sm font-medium text-[#0B1F3A] mb-2">
            Unique Marksheet ID
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              id="verify-ms-id"
              type="text"
              value={marksheetId}
              onChange={(e) => setMarksheetId(e.target.value)}
              placeholder="Enter official marksheet ID (e.g. MS-YYYY-USN-S4-V1)"
              className="flex-1 px-3.5 py-2.5 text-sm font-mono bg-white border border-[#DDE3EC] rounded-md text-[#0B1F3A] focus:outline-none focus:ring-2 focus:ring-[#1D5B9E]"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#0B1F3A] rounded-md hover:bg-[#13315C] transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Search className="w-4 h-4" />
              {loading ? 'Verifying...' : 'Verify Record'}
            </button>
          </div>
          <p className="mt-3 text-xs text-[#55657A]">
            Scan the QR code on an official PDF marksheet or enter its unique Marksheet ID above.
          </p>
        </form>

        {result && (
          <div className="bg-white border border-[#DDE3EC] rounded-lg p-6">
            <div className="flex items-start gap-4 pb-5 border-b border-[#DDE3EC]">
              {result.publicationStatus === 'official' && result.valid ? (
                <div className="w-11 h-11 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
              ) : result.publicationStatus === 'superseded' ? (
                <div className="w-11 h-11 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-6 h-6" />
                </div>
              ) : (
                <div className="w-11 h-11 rounded-full bg-red-50 text-red-700 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-6 h-6" />
                </div>
              )}
              <div>
                <h2 className="text-lg font-semibold text-[#0B1F3A]">
                  {result.publicationStatus === 'official' && result.valid
                    ? 'Authentic Official Marksheet'
                    : result.publicationStatus === 'superseded'
                      ? 'Superseded Marksheet Revision'
                      : 'Verification Failed'}
                </h2>
                <p className="text-sm text-[#55657A] mt-1">{result.message}</p>
              </div>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 pt-5 text-sm">
              <div>
                <dt className="text-xs text-[#55657A]">Marksheet ID</dt>
                <dd className="font-mono text-[#0B1F3A] mt-0.5">{result.marksheetId}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#55657A]">Publication Status</dt>
                <dd className="font-medium text-[#0B1F3A] capitalize mt-0.5">{result.publicationStatus.replace('_', ' ')}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#55657A]">Ed25519 Signature Check</dt>
                <dd className={`font-medium mt-0.5 ${result.signatureValid ? 'text-emerald-800' : 'text-red-800'}`}>
                  {result.signatureValid ? 'Valid Signature' : 'Not Verified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#55657A]">Root Hash Match</dt>
                <dd className={`font-medium mt-0.5 ${result.hashMatchesRecord ? 'text-emerald-800' : 'text-red-800'}`}>
                  {result.hashMatchesRecord ? 'Matches Signed Record' : 'Mismatch / Missing'}
                </dd>
              </div>
              {result.academicYear && (
                <div>
                  <dt className="text-xs text-[#55657A]">Academic Cycle</dt>
                  <dd className="text-[#0B1F3A] mt-0.5">{result.academicYear} · Semester {result.semester}</dd>
                </div>
              )}
              {result.publicKeyFingerprint && (
                <div>
                  <dt className="text-xs text-[#55657A]">Signing Key Fingerprint</dt>
                  <dd className="font-mono text-xs text-[#0B1F3A] mt-0.5">{result.publicKeyFingerprint}</dd>
                </div>
              )}
              {result.recordRootHash && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#55657A]">SHA-256 Record Root Hash</dt>
                  <dd className="font-mono text-xs text-[#0B1F3A] mt-0.5 break-all">{result.recordRootHash}</dd>
                </div>
              )}
            </dl>
          </div>
        )}
      </main>
    </div>
  );
}
