import {
  CheckCircle2,
  Clock,
  Lock,
  AlertTriangle,
  XCircle,
  FileEdit,
  EyeOff,
  RotateCcw,
} from 'lucide-react';
import type { CorrectionStatus, MarkStatus } from '../../shared/types';
import { formatCorrectionStatusLabel, formatMarkStatusLabel } from '../utils/academic';

export function MarkStatusText({ status }: { status: MarkStatus }) {
  const configs: Record<MarkStatus, { color: string; Icon: typeof CheckCircle2 }> = {
    published: { color: 'text-emerald-800', Icon: CheckCircle2 },
    finalized: { color: 'text-[#1D5B9E]', Icon: Lock },
    draft: { color: 'text-[#55657A]', Icon: FileEdit },
    withheld: { color: 'text-amber-800', Icon: EyeOff },
    absent: { color: 'text-red-800', Icon: XCircle },
    malpractice: { color: 'text-red-800', Icon: AlertTriangle },
    supplementary: { color: 'text-amber-800', Icon: RotateCcw },
  };
  const cfg = configs[status] || configs.draft;
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${cfg.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{formatMarkStatusLabel(status)}</span>
    </span>
  );
}

export function CorrectionStatusText({ status }: { status: CorrectionStatus | string }) {
  let color = 'text-[#55657A]';
  let Icon = Clock;

  if (status === 'approved' || status === 'resolved') {
    color = 'text-emerald-800';
    Icon = CheckCircle2;
  } else if (status === 'rejected') {
    color = 'text-red-800';
    Icon = XCircle;
  } else if (status === 'escalated_to_coe' || status === 'awaiting_post_publication_review') {
    color = 'text-amber-800';
    Icon = AlertTriangle;
  } else if (status === 'returned_for_info') {
    color = 'text-amber-800';
    Icon = RotateCcw;
  } else if (status === 'pending_admin' || status === 'forwarded_to_admin' || status === 'under_teacher_review') {
    color = 'text-[#1D5B9E]';
    Icon = Clock;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{formatCorrectionStatusLabel(status)}</span>
    </span>
  );
}
