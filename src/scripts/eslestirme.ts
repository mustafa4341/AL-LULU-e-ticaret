import { aramaMetni } from '../lib/kanalArama';

const arac = document.querySelector<HTMLElement>('[data-es-arac]');
const hepsi = document.querySelector<HTMLInputElement>('[data-es-hepsi]');
const pencere = document.querySelector<HTMLDialogElement>('[data-es-pencere]');
type Ozet = { ad:string; sku:string; kanal:string; kod:string; depo:number; bildirilen:number|string; hedef:number|string; durum:string };

if (arac && hepsi && pencere) {
  const ara = arac.querySelector<HTMLInputElement>('[data-es-ara]')!;
  const marka = arac.querySelector<HTMLSelectElement>('[data-es-marka]')!;
  const kategori = arac.querySelector<HTMLSelectElement>('[data-es-kategori]')!;
  const sayac = arac.querySelector<HTMLElement>('[data-es-sayac]')!;
  const incele = arac.querySelector<HTMLButtonElement>('[data-es-incele]')!;
  const bos = document.querySelector<HTMLElement>('[data-es-bos]')!;
  const sonuc = pencere.querySelector<HTMLElement>('[data-es-ozet]')!;
  const satirlar = [...document.querySelectorAll<HTMLElement>('[data-es-satir]')].map(el => {
    const sec = el.querySelector<HTMLInputElement>('[data-es-sec]')!;
    sec.hidden = false;
    return { el, sec, ara: aramaMetni(el.dataset.esSatir!), kategoriler: JSON.parse(el.dataset.kategoriler!) as string[] };
  });
  arac.hidden = hepsi.hidden = false;
  const gorunen = () => satirlar.filter(s => !s.el.hidden);
  const secilen = () => gorunen().filter(s => s.sec.checked);
  const ozet = () => secilen().flatMap(s => JSON.parse(s.sec.dataset.ozet!) as Ozet[]);
  function guncelle() {
    const n = gorunen().length;
    const a = secilen().length;
    sayac.textContent = n + ' ürün' + (a ? ' · ' + a + ' seçili' : '');
    hepsi!.checked = n > 0 && n === a;
    hepsi!.indeterminate = a > 0 && n > a;
    hepsi!.disabled = !n;
    incele.disabled = !a;
    bos.hidden = !!n;
  }
  function filtrele() {
    const q = aramaMetni(ara.value);
    for (const s of satirlar) {
      s.el.hidden = !s.ara.includes(q) || !!marka.value && s.el.dataset.marka !== marka.value
        || !!kategori.value && !s.kategoriler.includes(kategori.value);
      if (s.el.hidden) s.sec.checked = false;
    }
    guncelle();
  }
  arac.addEventListener('input',filtrele);
  hepsi.addEventListener('change', () => {
    for (const s of gorunen()) s.sec.checked = hepsi.checked;
    guncelle();
  });
  for (const s of satirlar) s.sec.addEventListener('change',guncelle);
  filtrele();
  incele.addEventListener('click', () => {
    sonuc.replaceChildren();
    for (const s of ozet()) {
      const kart = document.createElement('article');
      const ad = document.createElement('strong');
      const kod = document.createElement('small');
      const stok = document.createElement('span');
      ad.textContent = s.ad;
      kod.textContent = [s.kanal,s.kod,s.durum].join(' · ');
      stok.textContent = 'Depo ' + s.depo + '   ·   Son bildirim ' + s.bildirilen + '   →   Hedef ' + s.hedef;
      kart.append(ad,kod,stok);
      sonuc.append(kart);
    }
    pencere.showModal();
    pencere.scrollTop=0;
  });
  pencere.querySelector('[data-es-kapat]')!.addEventListener('click', () => pencere.close());
  pencere.querySelector('[data-es-indir]')!.addEventListener('click', () => {
    const alan = (x: string | number) => {
      const deger = String(x ?? '').replace(/[\r\n\t]/g, ' ');
      return '"' + (/^\s*[=+@-]/.test(deger) ? "'" : '') + deger.replaceAll('"','""') + '"';
    };
    const csv = ['Ürün;SKU;Kanal;İlan kodu;Depo;Son bildirim;Hedef;Durum',
      ...ozet().map(s => [s.ad,s.sku,s.kanal,s.kod,s.depo,s.bildirilen,s.hedef,s.durum].map(alan).join(';'))].join('\r\n');
    const a = document.createElement('a');
    a.download = 'kanal-stoklari.csv';
    a.href = URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8;'}));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}
