import { CIKTI_BASLIGI, CIKTI_DURUMU, type CiktiDurumu } from '../lib/topluCikti';

export function topluCikti(pencere: HTMLDialogElement) {
  const bilgi = pencere.querySelector<HTMLElement>('[role=status]')!;
  const satirlar = pencere.querySelector('ul')!;
  const tekrar = pencere.querySelector<HTMLButtonElement>('[data-tekrar]')!;
  const indir = pencere.querySelector<HTMLAnchorElement>('[download]')!;
  let mesgul = false;
  let dosya: string | undefined;
  const temizle = () => {
    if (dosya) URL.revokeObjectURL(dosya);
    dosya = undefined;
    indir.hidden = true;
    indir.removeAttribute('href');
  };
  pencere.addEventListener('close', temizle);
  pencere.addEventListener('cancel', e => { if (mesgul) e.preventDefault(); });

  return (dugme: HTMLButtonElement, secilen: string[], tur: string) => {
    if (mesgul || !secilen.length) return;
    const belge = dugme.dataset.yTopluEylem === 'belge';
    const toplama = dugme.dataset.yTopluEylem === 'toplama';
    const durumlar = new Map<string, CiktiDurumu>();
    const calistir = async (numaralar: string[]) => {
      if (mesgul) return;
      mesgul = true;
      temizle();
      tekrar.hidden = true;
      const kapat = pencere.querySelector<HTMLButtonElement>('[value=kapat]')!;
      kapat.disabled = true;
      bilgi.textContent = numaralar.length + ' sipariş işleniyor…';
      if (!pencere.open) pencere.showModal();
      const param = new URLSearchParams({ sonuc:'1' });
      for (const no of numaralar) param.append('no', no);
      try {
        let cevap: Response;
        if (belge) {
          param.set('islem','olustur');
          param.set('tur', tur);
          cevap = await fetch('/yonetim/finans/belge', {method:'POST', body:param, redirect:'error'});
        } else {
          if (toplama) param.set('tur','toplama');
          else param.set('bicim', dugme.dataset.bicim ?? 'a4');
          cevap = await fetch('/yonetim/finans/etiket?' + param, {redirect:'error'});
        }
        const kodlar = cevap.headers.get(CIKTI_BASLIGI)?.split(',') as CiktiDurumu[] | undefined;
        if (!cevap.ok || !kodlar || kodlar.length !== numaralar.length || kodlar.some(k => !Object.hasOwn(CIKTI_DURUMU, k))) throw Error();
        if (kodlar.includes('hazir')) {
          const veri = await cevap.blob();
          const zip = veri.type.includes('zip');
          if (!veri.size || (!zip && !veri.type.includes('pdf'))) throw Error();
          dosya = URL.createObjectURL(veri);
          indir.href = dosya;
          indir.download = zip ? 'siparis-belgeleri.zip' : toplama ? 'urun-toplama-listesi.pdf'
            : belge ? 'siparis-' + numaralar[kodlar.indexOf('hazir')] + '-' + tur + '.pdf' : 'magaza-etiketi.pdf';
          indir.hidden = false;
          indir.click();
        }
        numaralar.forEach((no,i) => durumlar.set(no, kodlar[i]!));
      } catch {
        for (const no of numaralar) durumlar.set(no, 'belirsiz');
      } finally {
        mesgul = false;
        kapat.disabled = false;
      }
      satirlar.replaceChildren();
      const yeniden: string[] = [];
      let hazir = 0;
      for (const no of secilen) {
        const kod = durumlar.get(no)!;
        if (kod === 'hazir') hazir++;
        if (kod === 'hata' || kod === 'okunamadi') yeniden.push(no);
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = '/yonetim/siparisler/' + encodeURIComponent(no);
        link.className = 'y-link';
        link.textContent = no;
        li.append(link, ' · ' + CIKTI_DURUMU[kod]);
        satirlar.append(li);
      }
      bilgi.textContent = hazir + ' hazır · ' + (secilen.length - hazir) + ' tamamlanamadı';
      tekrar.hidden = !yeniden.length;
      tekrar.textContent = 'Yalnızca başarısızları yeniden dene (' + yeniden.length + ')';
      tekrar.onclick = () => { void calistir(yeniden); };
    };
    satirlar.replaceChildren();
    void calistir(secilen);
  };
}
