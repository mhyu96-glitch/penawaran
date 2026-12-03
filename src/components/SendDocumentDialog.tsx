import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Mail, Copy, Smartphone, Check, Send, Sparkles, Link2, ShieldCheck, ShieldOff } from 'lucide-react';
import { showError, showSuccess } from '@/utils/toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/SessionContext';
import { formatCurrency, safeFormat } from '@/lib/utils';
// Tahap 4, item 2 — link publik bertoken (token mentah hanya tampil sekali).
import {
  buildPublicUrl,
  createPublicAccessToken,
  listActivePublicAccessTokens,
  revokePublicAccessTokens,
  type PublicAccessTokenMeta,
} from '@/utils/publicAccessToken';

interface SendDocumentDialogProps {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  docType: 'invoice' | 'quote';
  docId: string;
  docNumber: string;
  docTitle?: string | null;
  totalAmount?: number | null;
  clientName: string;
  clientEmail?: string | null;
  clientPhone?: string | null;
  publicLink: string;
  onSend: () => void;
}

const SendDocumentDialog = ({
  isOpen,
  setIsOpen,
  docType,
  docId,
  docNumber,
  docTitle,
  totalAmount,
  clientName,
  clientEmail,
  clientPhone,
  publicLink,
  onSend
}: SendDocumentDialogProps) => {
  const { user } = useAuth();
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [copied, setCopied] = useState(false);
  // Tahap 4, item 2 — link bertoken. tokenUrl hanya berisi token mentah
  // SEKALI setelah dibuat; menutup dialog membuangnya (tidak bisa dilihat
  // lagi karena yang tersimpan di DB hanya hash). activeTokens hanya
  // metadata (jumlah + kedaluwarsa), bukan nilai token.
  const [tokenUrl, setTokenUrl] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [activeTokens, setActiveTokens] = useState<PublicAccessTokenMeta[]>([]);
  const [tokenBusy, setTokenBusy] = useState(false);

  const buildBorneoWhatsAppMessage = (link: string = publicLink) => {
    const typeLabel = docType === 'invoice' ? 'Faktur Tagihan' : 'Surat Penawaran Resmi';
    const titleLine = docTitle ? `\n📌 Perihal: ${docTitle}` : '';
    const amountLine = typeof totalAmount === 'number' && totalAmount > 0 ? `\n💰 Total Investasi: ${formatCurrency(totalAmount)}` : '';
    return `Halo Bpk/Ibu ${clientName},\nBerikut kami kirimkan rincian ${typeLabel} dari Borneo Etam CCTV & POS:\n\n📄 No. Dokumen: ${docNumber}${titleLine}${amountLine}\n🛡️ Garansi Unit: 12 Bulan Resmi\n\nDetail rincian perangkat & dokumen resmi (A4 PDF) dapat diakses dan diunduh di tautan berikut:\n👉 ${link}\n\nTerima kasih atas kepercayaannya.\nBorneo Etam CCTV & POS Command Center`;
  };

  // Set default values when dialog opens
  useEffect(() => {
    if (isOpen) {
      setEmail(clientEmail || '');
      setPhone(clientPhone || '');
      const typeLabel = docType === 'invoice' ? 'Faktur' : 'Penawaran';
      setSubject(`${typeLabel} #${docNumber} - Borneo Etam CCTV & POS`);
      setMessage(buildBorneoWhatsAppMessage());
    }
  }, [isOpen, clientEmail, clientPhone, docNumber, docTitle, totalAmount, docType, clientName, publicLink, user]);

  // Tahap 4, item 2 — muat ulang status link bertoken tiap kali dialog
  // dibuka; token mentah yang pernah dibuat tidak pernah dimuat ulang.
  const refreshActiveTokens = async () => {
    try {
      setActiveTokens(await listActivePublicAccessTokens(supabase, docType, docId));
    } catch (err) {
      // Tabel token belum ada (migrasi belum diterapkan) atau RLS menolak:
      // jangan blokir dialog berbagi — pembuatan token akan menampilkan
      // error yang jelas bila dicoba.
      console.warn('Gagal memeriksa link bertoken:', err);
      setActiveTokens([]);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setTokenUrl(null);
    setTokenCopied(false);
    refreshActiveTokens();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, docId, docType]);

  const handleCreateToken = async () => {
    setTokenBusy(true);
    try {
      const rawToken = await createPublicAccessToken(supabase, docType, docId, 90);
      setTokenUrl(buildPublicUrl(publicLink, rawToken));
      showSuccess('Link bertoken dibuat. Salin sekarang — token tidak bisa dilihat lagi.');
      await refreshActiveTokens();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Gagal membuat link bertoken.');
    } finally {
      setTokenBusy(false);
    }
  };

  const handleRevokeTokens = async () => {
    setTokenBusy(true);
    try {
      const revoked = await revokePublicAccessTokens(supabase, docType, docId);
      setTokenUrl(null);
      setTokenCopied(false);
      showSuccess(
        revoked > 0
          ? `Link bertoken dicabut (${revoked} link tidak lagi berlaku).`
          : 'Tidak ada link bertoken aktif untuk dicabut.',
      );
      await refreshActiveTokens();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Gagal mencabut link bertoken.');
    } finally {
      setTokenBusy(false);
    }
  };

  const handleCopyTokenLink = () => {
    if (!tokenUrl) return;
    navigator.clipboard.writeText(tokenUrl);
    setTokenCopied(true);
    setTimeout(() => setTokenCopied(false), 2000);
    showSuccess('Link bertoken berhasil disalin!');
  };

  // K-2/K-3 tindak lanjut — token otomatis saat dokumen dikirim: dokumen
  // yang dikirim HARUS punya link bertoken yang bisa dibagikan, karena
  // update-quote-status kini wajib token dan link UUID polos mati begitu
  // token pertama ada. Bila sudah ada token aktif, JANGAN buat baru —
  // token mentah yang lama tidak tersimpan di mana pun, jadi URL bertoken
  // yang dulu dibagikan tetap yang berlaku (mengembalikan null = pakai
  // pesan/link yang sudah ada). Hanya bila BELUM ada token aktif, buat
  // satu dan kembalikan URL bertokennya untuk dipakai di pesan kirim.
  // Gagal membuat token TIDAK memblokir pengiriman: tanpa token, link
  // lama tetap jalan (jendela legacy) sampai token pertama berhasil dibuat.
  const ensureTokenUrlForSend = async (): Promise<string | null> => {
    try {
      const active = await listActivePublicAccessTokens(supabase, docType, docId);
      setActiveTokens(active);
      if (active.length > 0) return null;
      const rawToken = await createPublicAccessToken(supabase, docType, docId, 90);
      const url = buildPublicUrl(publicLink, rawToken);
      setTokenUrl(url);
      await refreshActiveTokens();
      return url;
    } catch (err) {
      console.warn('Gagal membuat link bertoken saat mengirim:', err);
      showError(err instanceof Error ? err.message : 'Gagal membuat link bertoken; dokumen dikirim dengan tautan lama.');
      return null;
    }
  };

  // Kedaluwarsa terdekat dari token aktif; null berarti ada token aktif
  // tanpa kedaluwarsa (atau tidak ada token aktif — pemakaian di UI sudah
  // mengecek activeTokens.length dulu).
  const activeTokenExpiry = activeTokens.length === 0
    ? null
    : activeTokens.some((t) => !t.expires_at)
      ? null
      : activeTokens
          .map((t) => t.expires_at as string)
          .sort()[0];

  const handleCopyLink = () => {
    navigator.clipboard.writeText(publicLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    showSuccess('Tautan berhasil disalin!');
  };

  const handleSendEmail = async () => {
    if (!email) {
      showError('Alamat email penerima wajib diisi.');
      return;
    }
    
    setIsSending(true);

    // K-2/K-3 tindak lanjut: pastikan dokumen punya link bertoken saat
    // dikirim; URL bertoken dipakai di pesan ke klien.
    const tokenUrlForSend = await ensureTokenUrlForSend();
    if (tokenUrlForSend) setMessage(buildBorneoWhatsAppMessage(tokenUrlForSend));

    // 1. Simulate Sending Email (In a real app, call an Edge Function here)
    // For now, we just log it and update status
    await new Promise(resolve => setTimeout(resolve, 1000));

    // 2. Update Document Status & Log Activity
    const table = docType === 'invoice' ? 'invoices' : 'quotes';
    
    // Update status only if it's currently 'Draf'
    const { error: updateError } = await supabase
        .from(table)
        .update({ status: 'Terkirim' })
        .eq('id', docId)
        .eq('status', 'Draf');

    if (updateError) console.error("Error updating status:", updateError);

    // Log Activity
    await supabase.from('document_activities').insert({
        user_id: user?.id,
        [docType === 'invoice' ? 'invoice_id' : 'quote_id']: docId,
        activity_type: 'email_sent',
        description: `Mengirim ${docType === 'invoice' ? 'faktur' : 'penawaran'} via email ke ${email}.`
    });

    showSuccess(`Email berhasil dikirim ke ${email}`);
    setIsSending(false);
    // Bila token BARU dibuat saat pengiriman ini, JANGAN tutup dialog:
    // token mentah hanya tampil sekali di bagian Link Bertoken di atas,
    // dan link lama mati begitu token pertama ada — pemilik harus
    // menyalin URL bertoken itu untuk klien sebelum dialog ditutup.
    if (tokenUrlForSend) {
      showSuccess('Salin link bertoken di atas untuk klien — token tidak bisa dilihat lagi setelah dialog ditutup.');
      onSend();
      return;
    }
    setIsOpen(false);
    onSend();
  };

  const handleWhatsApp = async () => {
    if (!phone.trim()) {
        showError("Nomor telepon klien tidak tersedia.");
        return;
    }
    
    // Clean phone number
    let formattedPhone = phone.replace(/\D/g, '');
    if (formattedPhone.startsWith('0')) formattedPhone = '62' + formattedPhone.slice(1);
    if (!formattedPhone) {
      showError("Format nomor telepon klien tidak valid.");
      return;
    }

    // K-2/K-3 tindak lanjut: pastikan dokumen punya link bertoken saat
    // dikirim; pesan WhatsApp memakai URL bertoken itu.
    const tokenUrlForSend = await ensureTokenUrlForSend();
    const text = tokenUrlForSend ? buildBorneoWhatsAppMessage(tokenUrlForSend) : message;
    if (tokenUrlForSend) setMessage(text);
    const encodedMsg = encodeURIComponent(text);
    window.open(`https://wa.me/${formattedPhone}?text=${encodedMsg}`, '_blank');
    
    // Log activity for WA too
    supabase.from('document_activities').insert({
        user_id: user?.id,
        [docType === 'invoice' ? 'invoice_id' : 'quote_id']: docId,
        activity_type: 'email_sent', // Reusing this type or add 'message_sent'
        description: `Mengirim ${docType === 'invoice' ? 'faktur' : 'penawaran'} via WhatsApp.`
    }).then(() => onSend());
  };

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Kirim {docType === 'invoice' ? 'Faktur' : 'Penawaran'}</DialogTitle>
          <DialogDescription>
            Bagikan dokumen ini kepada klien Anda melalui metode berikut.
          </DialogDescription>
        </DialogHeader>
        
        <div className="space-y-6 py-4">
            {/* Direct Link Section */}
            <div className="space-y-2">
                <Label>Tautan Publik</Label>
                <div className="flex gap-2">
                    <Input value={publicLink} readOnly className="bg-muted" />
                    <Button size="icon" variant="outline" onClick={handleCopyLink}>
                        {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                    </Button>
                </div>
            </div>

            {/* Tahap 4, item 2 — Link bertoken. Alur berbagi lama di atas/bawah
                tidak diubah: tautan publik & pesan WhatsApp tetap memakai
                link lama. Link bertoken adalah opsi tambahan yang lebih
                aman: hanya pemegang token yang bisa membuka dokumen setelah
                token pertama dibuat (link lama tanpa token jadi tidak
                berlaku). */}
            <div className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3">
                <Label className="flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4" /> Link Bertoken
                </Label>
                <p className="text-xs text-muted-foreground">
                    Link dengan token hanya bisa dibuka pemegang token. Setelah token pertama dibuat, tautan publik di atas tidak lagi bisa dibuka tanpa token.
                </p>
                {activeTokens.length > 0 && (
                    <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        Ada {activeTokens.length} link bertoken aktif
                        {activeTokenExpiry
                            ? ` • berlaku sampai ${safeFormat(activeTokenExpiry, 'd MMMM yyyy')}`
                            : ' • ada yang tanpa kedaluwarsa'}
                    </p>
                )}
                {tokenUrl ? (
                    <>
                        <div className="flex gap-2">
                            <Input value={tokenUrl} readOnly className="bg-background" />
                            <Button size="icon" variant="outline" onClick={handleCopyTokenLink}>
                                {tokenCopied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                            </Button>
                        </div>
                        <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                            Simpan/salin sekarang — token ini tidak bisa dilihat lagi setelah dialog ditutup.
                        </p>
                    </>
                ) : (
                    <Button variant="outline" size="sm" onClick={handleCreateToken} disabled={tokenBusy}>
                        <Link2 className="mr-2 h-4 w-4" />
                        {tokenBusy ? 'Membuat...' : 'Buat link bertoken'}
                    </Button>
                )}
                {activeTokens.length > 0 && (
                    <div>
                        <Button variant="ghost" size="sm" onClick={handleRevokeTokens} disabled={tokenBusy} className="text-destructive hover:text-destructive">
                            <ShieldOff className="mr-2 h-4 w-4" />
                            {tokenBusy ? 'Memproses...' : 'Cabut link bertoken'}
                        </Button>
                    </div>
                )}
            </div>

            <div className="relative">
                <div className="absolute inset-0 flex items-center"><span className="w-full border-t" /></div>
                <div className="relative flex justify-center text-xs uppercase"><span className="bg-background px-2 text-muted-foreground">Atau kirim pesan</span></div>
            </div>

            {/* Email Form */}
            <div className="space-y-3">
                <div className="space-y-1">
                    <Label htmlFor="email">Email Penerima</Label>
                    <Input id="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="nama@klien.com" />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="phone">Nomor WhatsApp Klien</Label>
                    <Input
                      id="phone"
                      inputMode="tel"
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                      placeholder="Contoh: 081234567890"
                    />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="subject">Subjek</Label>
                    <Input id="subject" value={subject} onChange={e => setSubject(e.target.value)} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="message">Pesan</Label>
                    <Textarea id="message" value={message} onChange={e => setMessage(e.target.value)} rows={4} />
                </div>
            </div>
        </div>

        <DialogFooter className="flex-col sm:flex-row gap-2">
            {phone.trim() && (
                <Button variant="outline" onClick={handleWhatsApp} className="w-full sm:w-auto">
                    <Smartphone className="mr-2 h-4 w-4" /> WhatsApp
                </Button>
            )}
            <Button onClick={handleSendEmail} disabled={isSending} className="w-full sm:w-auto">
                {isSending ? 'Mengirim...' : <><Mail className="mr-2 h-4 w-4" /> Kirim Email</>}
            </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default SendDocumentDialog;
