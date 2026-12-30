import jsPDF from 'jspdf';
import QRCode from 'qrcode';
import type {
  ConsolidatedSubjectRow,
  InstitutionSettings,
  MarksheetRecord,
} from '../../shared/types';

export async function generateMarksheetPdf(params: {
  marksheet: MarksheetRecord;
  rows: ConsolidatedSubjectRow[];
  institution: InstitutionSettings;
}): Promise<void> {
  const { marksheet, rows, institution } = params;
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const margin = 42;

  // Outer institutional border
  pdf.setDrawColor(11, 31, 58);
  pdf.setLineWidth(1.5);
  pdf.rect(24, 24, pageW - 48, pdf.internal.pageSize.getHeight() - 48);
  pdf.setLineWidth(0.5);
  pdf.rect(29, 29, pageW - 58, pdf.internal.pageSize.getHeight() - 58);

  // Header band
  pdf.setFillColor(11, 31, 58);
  pdf.rect(29, 29, pageW - 58, 86, 'F');

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(18);
  pdf.text(institution.name.toUpperCase(), pageW / 2, 60, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text(institution.address, pageW / 2, 78, { align: 'center' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.text(
    `OFFICIAL STATEMENT OF MARKS · SEMESTER ${marksheet.semester} (${marksheet.academicYear})`,
    pageW / 2,
    99,
    { align: 'center' }
  );

  // Superseded watermark notice if applicable
  let y = 140;
  if (marksheet.status === 'superseded') {
    pdf.setFillColor(254, 243, 199);
    pdf.rect(margin, y - 14, pageW - margin * 2, 24, 'F');
    pdf.setTextColor(146, 64, 14);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.text(
      `SUPERSEDED COPY — Replaced by ${marksheet.supersededBy || 'a later authorized revision'}`,
      pageW / 2,
      y + 2,
      { align: 'center' }
    );
    y += 28;
  }

  // Student metadata grid
  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  const drawPair = (label: string, value: string, x: number, rowY: number) => {
    pdf.setFont('helvetica', 'bold');
    pdf.text(`${label}:`, x, rowY);
    pdf.setFont('helvetica', 'normal');
    pdf.text(value, x + 88, rowY);
  };
  drawPair('Student Name', marksheet.studentName, margin, y);
  drawPair('USN / Reg No', marksheet.studentUsn, pageW / 2 + 12, y);
  y += 18;
  drawPair('Department', marksheet.departmentName, margin, y);
  drawPair('Course / Sec', `${marksheet.courseName} · Sec ${marksheet.section}`, pageW / 2 + 12, y);
  y += 18;
  drawPair('Marksheet ID', marksheet.marksheetId, margin, y);
  drawPair('Published Date', new Date(marksheet.issuedAt).toLocaleDateString('en-IN'), pageW / 2 + 12, y);
  y += 26;

  // Table Header
  pdf.setFillColor(244, 246, 249);
  pdf.rect(margin, y, pageW - margin * 2, 24, 'F');
  pdf.setDrawColor(221, 227, 236);
  pdf.line(margin, y + 24, pageW - margin, y + 24);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.text('Code', margin + 6, y + 15);
  pdf.text('Subject Title', margin + 56, y + 15);
  pdf.text('Cr', margin + 252, y + 15, { align: 'right' });
  pdf.text('Int', margin + 292, y + 15, { align: 'right' });
  pdf.text('Ext', margin + 332, y + 15, { align: 'right' });
  pdf.text('Total / Max', margin + 408, y + 15, { align: 'right' });
  pdf.text('Grade', margin + 455, y + 15, { align: 'right' });
  pdf.text('Status', margin + 506, y + 15, { align: 'right' });
  y += 24;

  pdf.setFont('helvetica', 'normal');
  for (const r of rows) {
    pdf.setTextColor(11, 31, 58);
    pdf.setFontSize(8.5);
    pdf.text(r.subjectCode, margin + 6, y + 16);
    pdf.text(r.subjectName.slice(0, 38), margin + 56, y + 16);
    pdf.text(String(r.credits), margin + 252, y + 16, { align: 'right' });
    pdf.text(`${r.internalTotal}/${r.internalMax}`, margin + 292, y + 16, { align: 'right' });
    pdf.text(`${r.externalTotal}/${r.externalMax}`, margin + 332, y + 16, { align: 'right' });
    pdf.text(`${r.totalObtained} / ${r.totalMax}`, margin + 408, y + 16, { align: 'right' });
    pdf.setFont('helvetica', 'bold');
    pdf.text(r.grade, margin + 455, y + 16, { align: 'right' });
    pdf.setFont('helvetica', 'normal');
    pdf.text(r.status === 'published' ? 'Official' : r.status, margin + 506, y + 16, { align: 'right' });
    pdf.setDrawColor(235, 240, 246);
    pdf.line(margin, y + 24, pageW - margin, y + 24);
    y += 24;
  }

  // Summary Box
  y += 18;
  pdf.setFillColor(244, 246, 249);
  pdf.rect(margin, y, pageW - margin * 2, 54, 'F');
  pdf.setDrawColor(221, 227, 236);
  pdf.rect(margin, y, pageW - margin * 2, 54);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text(`Total: ${marksheet.totalObtained} / ${marksheet.totalMax}`, margin + 16, y + 23);
  pdf.text(`Percentage: ${marksheet.percentage}%`, margin + 170, y + 23);
  pdf.text(`SGPA: ${marksheet.sgpa.toFixed(2)}`, margin + 315, y + 23);
  pdf.text(`Result: ${marksheet.overallStatus}`, margin + 415, y + 23);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(85, 101, 122);
  pdf.text(`Record Root SHA-256: ${marksheet.recordRootHash}`, margin + 16, y + 41);

  // QR Code & Verification Footer
  const verifyUrl = `${window.location.origin}/?verify=${encodeURIComponent(marksheet.marksheetId)}`;
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 140,
    margin: 1,
    color: { dark: '#0B1F3A', light: '#FFFFFF' },
  });

  const footerY = 665;
  pdf.addImage(qrDataUrl, 'PNG', margin, footerY, 86, 86);

  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text('Cryptographic Verification', margin + 102, footerY + 14);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(85, 101, 122);
  pdf.text(
    'Scan this QR code to verify publication authenticity, Ed25519 signature status,',
    margin + 102,
    footerY + 29
  );
  pdf.text(
    'and whether this marksheet has been superseded by a later authorized revision.',
    margin + 102,
    footerY + 41
  );
  pdf.setFont('courier', 'normal');
  pdf.setFontSize(7.5);
  pdf.text(`Key Fingerprint: ${marksheet.publicKeyFingerprint}`, margin + 102, footerY + 58);
  pdf.text(`Signature (Ed25519): ${marksheet.signatureBase64.slice(0, 46)}...`, margin + 102, footerY + 70);

  // Signatory line
  pdf.setDrawColor(11, 31, 58);
  pdf.line(pageW - margin - 140, footerY + 62, pageW - margin, footerY + 62);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(11, 31, 58);
  pdf.text('Controller of Examinations', pageW - margin - 70, footerY + 75, { align: 'center' });

  pdf.save(`${marksheet.marksheetId}.pdf`);
}
