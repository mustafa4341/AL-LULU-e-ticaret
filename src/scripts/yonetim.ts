import { topluCikti } from './topluCikti';
import { bildirim, onayla } from './etkilesim';
import { olcek } from './olcek';
import { formatTL, sepetteFiyat, setToplamlari } from '../lib/fiyat';
import { kod, sayiCoz } from '../lib/form';

const root = document.documentElement;
const menuDugmeleri = [...document.querySelectorAll<HTMLButtonElement>('[data-menu-ac]')];
const scrim = document.querySelector<HTMLElement>('[data-menu-kapat]');
const dar = matchMedia('(max-width: 999px)');
let menuOdak: HTMLButtonElement | undefined;

function mobilMenu(acik: boolean) {
  root.dataset.yMobile = acik ? 'acik' : 'kapali';
  if (scrim) scrim.hidden = !acik;
  for (const dugme of menuDugmeleri) dugme.setAttribute('aria-expanded', String(acik));
}
function menuDurumu() {
  mobilMenu(false);
  if (!dar.matches) menuDugmeleri[0]?.setAttribute('aria-expanded', String(root.dataset.yMenu !== 'kapali'));
}
menuDurumu();
dar.addEventListener('change', menuDurumu);
window.addEventListener('pageshow', (e) => { if (e.persisted) menuDurumu(); });
for (const dugme of menuDugmeleri) dugme.addEventListener('click', () => {
  if (dar.matches) {
    menuOdak = dugme;
    mobilMenu(root.dataset.yMobile !== 'acik');
    if (root.dataset.yMobile === 'acik') document.querySelector<HTMLElement>('.y-sidebar .is-grup, .y-sidebar .y-nav-link')?.focus();
    return;
  }
  root.dataset.yMenu = root.dataset.yMenu === 'kapali' ? 'acik' : 'kapali';
  try { localStorage.setItem('y-menu', root.dataset.yMenu); } catch {}
  menuDurumu();
});
function mobilMenuKapat() { mobilMenu(false); menuOdak?.focus(); }
/* Tablo satır aralığı (Rahat / Sıkı): cihaza özel, yalnız görünüm */
const yogunlukDugmeleri = [...document.querySelectorAll<HTMLButtonElement>('[data-yogunluk]')];
const yogunlukYaz = () => yogunlukDugmeleri.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.yogunluk === (root.dataset.yYogunluk ?? 'rahat'))));
yogunlukYaz();
for (const b of yogunlukDugmeleri) b.addEventListener('click', () => {
  root.dataset.yYogunluk = b.dataset.yogunluk;
  try { localStorage.setItem('y-yogunluk', b.dataset.yogunluk ?? 'rahat'); } catch {}
  yogunlukYaz();
});
scrim?.addEventListener('click', mobilMenuKapat);
document.querySelector('.y-sidebar')?.addEventListener('click', (e) => {
  if (dar.matches && (e.target as Element).closest('a')) mobilMenu(false);
});

/* Seçince doğrudan o adrese giden kutular (sayfa başına kayıt gibi) */
for (const sec of document.querySelectorAll<HTMLSelectElement>('select[data-y-git]')) sec.addEventListener('change', () => { location.href = sec.value; });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && root.dataset.yMobile === 'acik') mobilMenuKapat();
});

const degistir = (el: Element | null) => el?.closest('form')?.dispatchEvent(new Event('input', { bubbles: true }));
document.addEventListener('click', (e) => {
  const hedef = e.target as Element;
  const dialogId = hedef.closest<HTMLElement>('[data-y-dialog]')?.dataset.yDialog;
  const dialog = dialogId && document.getElementById(dialogId);
  if (dialog instanceof HTMLDialogElement && !dialog.open) {
    dialog.showModal();
    dialog.querySelector<HTMLElement>('input:not([type="hidden"]), select')?.focus();
  }
  const kopya = hedef.closest<HTMLButtonElement>('[data-kopyala]');
  if (kopya?.dataset.kopyala) {
    const deger = kopya.dataset.kopyala;
    const tamam = (ok: boolean) => {
      if (ok) bildirim('Kopyalandı: ' + deger);
      else {
        const metin = kopya.closest('.belge-no')?.querySelector('strong');
        if (metin) window.getSelection()?.selectAllChildren(metin);
        bildirim('Panoya erişilemedi. Elle kopyalayın — ' + deger, true);
      }
    };
    if (navigator.clipboard) void navigator.clipboard.writeText(deger).then(() => tamam(true), () => tamam(false));
    else tamam(false);
  }
  const ekle = hedef.closest('[data-tekrar-ekle]');
  const sablon = ekle?.parentElement?.querySelector('template');
  if (ekle && sablon?.content.firstElementChild) {
    const satir = sablon.content.firstElementChild.cloneNode(true) as HTMLElement;
    if (sablon.parentElement === ekle.parentElement) sablon.before(satir); else ekle.before(satir);
    satir.querySelector<HTMLElement>('input, textarea, select')?.focus();
    degistir(satir);
  }
  const sil = hedef.closest('[data-tekrar-sil]');
  if (sil) {
    const form = sil.closest('form');
    sil.closest('.y-tekrar__satir')?.remove();
    degistir(form);
  }
  const ana = hedef.closest('[data-ana-foto]');
  if (ana) {
    const gorsel = ana.closest('.y-gorsel');
    if (!gorsel) return;
    gorsel.parentElement?.prepend(gorsel);
    const yeniAna = gorsel.closest('form')?.querySelector<HTMLInputElement>('[name="yeniAnaFoto"]');
    if (yeniAna) yeniAna.value = '';
    gorsel.closest('form')?.querySelectorAll('[data-yeni-ana]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    gorsel.parentElement?.querySelectorAll('.y-gorsel').forEach((node, i) => {
      const girdi = node.querySelector<HTMLInputElement>('[name="gorsel_sira"]');
      if (girdi) girdi.value = String(i + 1);
      node.classList.toggle('y-gorsel--ana', i === 0);
      // Etiket de yer değiştirir: "Ana fotoğraf" rozeti yeni ilk fotoğrafa, düğme diğerlerine
      const ust = node.querySelector('.y-gorsel-ust');
      if (ust) ust.innerHTML = i === 0
        ? '<span class="y-chip y-chip--yesil">Ana fotoğraf</span>'
        : '<button type="button" class="y-link" data-ana-foto>Ana fotoğraf yap</button>';
    });
    degistir(gorsel);
    bildirim('Ana fotoğraf seçildi. Kalıcı olması için Kaydet’e basın.');
  }
});

document.querySelectorAll<HTMLDialogElement>('dialog[data-hata-ac="1"]').forEach((d) => d.showModal());

for (const alan of document.querySelectorAll<HTMLElement>('[data-panel-secim]')) {
  const kayitlar = [...alan.querySelectorAll<HTMLElement>('[data-panel-kayit]')];
  const dugmeler = [...alan.querySelectorAll<HTMLElement>('[data-panel-sec]')];
  const bos = alan.querySelector<HTMLElement>('[data-panel-bos]');
  const kaydiBirak = () => {
    const form = kayitlar.find((x) => !x.hidden)?.querySelector<HTMLFormElement>('form[data-editor]');
    if (!form || !degisenler.has(form)) return true;
    if (!confirm('Kaydedilmemiş değişiklikler silinsin mi?')) return false;
    form.reset();
    form.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  const sec = (id?: string, adresGuncelle = false) => {
    const aktifKayit = kayitlar.find((k) => k.id === id);
    for (const kayit of kayitlar) kayit.hidden = kayit.id !== id;
    for (const dugme of dugmeler) {
      const secili = dugme.dataset.panelSec === id;
      dugme.setAttribute('aria-expanded', String(secili));
      dugme.closest('tr')?.classList.toggle('is-inceleme', secili);
    }
    if (bos) bos.hidden = !!id;
    alan.classList.toggle('has-secim', !!id);
    if (adresGuncelle && alan.classList.contains('sm-calisma-duzeni')) {
      const u = new URL(location.href);
      u.searchParams.delete('hizli');
      if (aktifKayit?.dataset.siparisAnahtar) u.searchParams.set('sec', aktifKayit.dataset.siparisAnahtar);
      else u.searchParams.delete('sec');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
  };
  const ilk = kayitlar.find((x) => !x.hidden);
  sec(ilk?.id);
  alan.dataset.panelHazir = '1';
  for (const dugme of dugmeler) {
    if (dugme instanceof HTMLButtonElement) dugme.hidden = false;
    dugme.addEventListener('click', (e) => {
      if (e instanceof MouseEvent && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)) return;
      const kayit = kayitlar.find((x) => x.id === dugme.dataset.panelSec);
      if (!kayit) return;
      e.preventDefault();
      if (!kaydiBirak()) return;
      sec(kayit.hidden ? kayit.id : undefined, true);
      if (!kayit.hidden) {
        if (matchMedia('(max-width: 1199px)').matches) kayit.scrollIntoView({ block: 'start' });
        kayit.querySelector<HTMLElement>('[data-panel-kapat]')?.focus({ preventScroll: true });
      }
    });
  }
  for (const kayit of kayitlar) {
    kayit.querySelector('[data-panel-kapat]')?.addEventListener('click', (e) => {
      e.preventDefault();
      if (!kaydiBirak()) return;
      sec(undefined, true);
      dugmeler.find((x) => x.dataset.panelSec === kayit.id)?.focus();
    });
    const sekmeDugmeleri = [...kayit.querySelectorAll<HTMLButtonElement>('[data-sp-sekme]')];
    const sekmeIcerikleri = [...kayit.querySelectorAll<HTMLElement>('[data-sp-icerik]')];
    const sekmeAc = (ad: string) => {
      for (const b of sekmeDugmeleri) b.setAttribute('aria-selected', String(b.dataset.spSekme === ad));
      for (const c of sekmeIcerikleri) c.hidden = c.dataset.spIcerik !== ad;
    };
    for (const b of sekmeDugmeleri) {
      b.addEventListener('click', () => { if (b.dataset.spSekme) sekmeAc(b.dataset.spSekme); });
    }
    kayit.querySelectorAll<HTMLButtonElement>('[data-sp-odak]').forEach((odakBtn) => {
      odakBtn.addEventListener('click', () => {
        if (odakBtn.dataset.spHedefSekme) sekmeAc(odakBtn.dataset.spHedefSekme);
        const kutu = odakBtn.dataset.spOdak ? document.getElementById(odakBtn.dataset.spOdak) : null;
        if (kutu) {
          kutu.classList.add('is-vurgulu');
          kutu.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          kutu.querySelector<HTMLElement>('input:not([type="hidden"]), select, button')?.focus({ preventScroll: true });
          window.setTimeout(() => kutu.classList.remove('is-vurgulu'), 1800);
        }
      });
    });
  }
}

/* ---------- Sipariş listesi: toplu işlem çubuğu (yalnızca seçim yapınca görünür) ---------- */
const toplu = document.querySelector<HTMLElement>('[data-y-toplu]');
if (toplu) {
  const kutular = [...document.querySelectorAll<HTMLInputElement>('[data-y-secim-kutusu]')];
  const tumu = document.querySelector<HTMLInputElement>('[data-y-tumu]');
  const sayac = toplu.querySelector<HTMLElement>('[data-y-secim]');
  const onizleme = toplu.querySelector<HTMLElement>('[data-y-secim-onizleme]');
  const topluOnay = document.querySelector<HTMLDialogElement>('[data-y-toplu-onay]');
  const islemOzeti = topluOnay?.querySelector<HTMLElement>('[data-y-toplu-ozet]');
  const siparisOzeti = topluOnay?.querySelector<HTMLElement>('[data-y-toplu-siparisler]');
  let bekleyenIslem: HTMLButtonElement | undefined;
  const secili = () => kutular.filter((x) => x.checked).map((x) => x.value);
  const secimDurumu = () => {
    const n = secili().length;
    toplu.hidden = n === 0;
    // Web belge ve adres etiketi tek seferde en çok 30 sipariş alır (sunucu sınırı); sayfa başına 50–100 kayıtta aşılabilir
    if (sayac) sayac.textContent = n + ' sipariş seçili' + (n > 30 ? ' · belge için en çok 30' : '');
    toplu.querySelectorAll<HTMLButtonElement>('[data-y-toplu-eylem]').forEach((x) => { x.disabled = n > 30; });
    if (onizleme) onizleme.textContent = secili().join(' · ');
    kutular.forEach((x) => x.closest('tr')?.classList.toggle('is-secili', x.checked));
    if (tumu) { tumu.checked = n > 0 && n === Math.min(30, kutular.length); tumu.indeterminate = n > 0 && !tumu.checked; }
  };
  tumu?.addEventListener('change', () => { kutular.forEach((box, i) => { box.checked = tumu.checked && i < 30; }); secimDurumu(); });
  kutular.forEach((x) => x.addEventListener('change', () => {
    if (secili().length > 30) { x.checked = false; bildirim('En fazla 30 sipariş seçebilirsiniz.', true); }
    secimDurumu();
  }));
  toplu.querySelector('[data-y-toplu-temizle]')?.addEventListener('click', () => { kutular.forEach((x) => { x.checked = false; }); secimDurumu(); });
  const cikti = topluCikti(document.querySelector<HTMLDialogElement>('[data-cikti-sonucu]')!);
  const calistir = (b: HTMLButtonElement) => {
    cikti(b, secili(), toplu.querySelector<HTMLSelectElement>('[data-y-toplu-tur]')?.value ?? 'ozet');
  };
  toplu.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-y-toplu-eylem]');
    if (!b || !secili().length) return;
    if (!topluOnay || !islemOzeti || !siparisOzeti) { calistir(b); return; }
    bekleyenIslem = b;
    const tur = toplu.querySelector<HTMLSelectElement>('[data-y-toplu-tur]')?.selectedOptions[0]?.textContent;
    islemOzeti.textContent = b.dataset.yTopluEylem === 'belge' ? `${tur ?? 'Belge'} · PDF / ZIP hazırlanacak.`
      : `${b.textContent?.trim()} · PDF hazırlanacak.`;
    siparisOzeti.textContent = secili().join(' · ');
    topluOnay.showModal();
  });
  topluOnay?.addEventListener('submit', (e) => {
    const b = bekleyenIslem;
    bekleyenIslem = undefined;
    if (b && ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'indir') calistir(b);
  });
  secimDurumu();
}

/* Son seçilen liste filtresi (kanal, sıralama) çerezde saklanır; sunucu adres boşken onu okur.
 * Eskiden tarayıcı sayfayı açtıktan sonra filtreli adrese ikinci kez gidiyordu (her açılış iki kat sürüyordu). */
const filtreCerezi = (ad: string, deger: string) => {
  document.cookie = `${ad}=${encodeURIComponent(deger)}; path=/yonetim; max-age=7776000; samesite=strict${location.protocol === 'https:' ? '; secure' : ''}`;
};
document.querySelectorAll<HTMLFormElement>('[data-filtre-form]').forEach((form) => {
  const ad = 'y-filtre-' + form.dataset.filtreForm;
  const alanlar = [...form.querySelectorAll<HTMLSelectElement>('select[name]')];
  try {
    // Eski yöntemle (tarayıcı depolaması) kaydedilmiş filtreyi bir kez çereze taşı
    const eski = localStorage.getItem(ad);
    if (eski !== null) { if (!document.cookie.includes(ad + '=')) filtreCerezi(ad, eski); localStorage.removeItem(ad); }
  } catch { /* depolama kapalı */ }
  form.addEventListener('submit', () => filtreCerezi(ad, new URLSearchParams(alanlar.map((a) => [a.name, a.value])).toString()));
});

const formlar = [...document.querySelectorAll<HTMLFormElement>('form[data-editor]')];
const degisenler = new Set<HTMLFormElement>();
let gonderiliyor = false;
const ayrilmaIzni = new WeakSet<HTMLFormElement>();
window.addEventListener('beforeunload', (e) => {
  if (!gonderiliyor && degisenler.size) e.preventDefault();
});
window.addEventListener('pageshow', () => { gonderiliyor = false; });
/*
 * Aynı sayfadaki ikinci bir form (ör. ürün sayfasında "Kargo ve paketlemeyi kaydet") gönderilirken ana düzenleme formunda
 * kaydedilmemiş değişiklik varsa açık bir uyarı (P2-1): tarayıcının genel "sayfadan ayrıl" kutusu yerine ne kaybolacağı söylenir.
 */
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || form.method === 'dialog' || form.matches('[data-editor]') || e.defaultPrevented) return;
  const kirli = [...degisenler].filter((x) => x !== form && x.isConnected);
  if (!kirli.length) return;
  if (ayrilmaIzni.delete(form)) { gonderiliyor = true; return; }
  e.preventDefault(); e.stopImmediatePropagation();
  const dugme = e.submitter;
  void onayla('Yine de devam edilsin mi? Bu sayfada kaydedilmemiş değişiklikler var (ör. Genel Bilgiler / Satış İçeriği sekmeleri). Bu düğme yalnız kendi bölümünü kaydeder; diğer değişiklikler kaybolur. Önce üstteki “Kaydet” ile kaydedebilirsiniz.', { evet: 'Devam et', hayir: 'Sayfaya dön', tehlike: true })
    .then((tamam) => { if (tamam) { ayrilmaIzni.add(form); form.requestSubmit(dugme); } });
}, true);

function alanOzeti(alan: ParentNode) {
  // Başka bir forma ait alanlar (form="…" özniteliği, ör. ürün sayfasındaki "Kargo ve paketleme") bu formun değişikliği sayılmaz
  return JSON.stringify([...alan.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input[name]:not([name="aktifBolum"]), textarea[name], select[name]')]
    .filter((x) => !x.form || x.form === x.closest('form')).map((x) => [
    x.name,
    x instanceof HTMLInputElement && x.type === 'file' ? [...(x.files ?? [])].map((f) => [f.name, f.size, f.lastModified]) :
      x instanceof HTMLInputElement && ['checkbox', 'radio'].includes(x.type) ? [x.value, x.checked] : x.value,
  ]));
}
/** Kaç alanın değiştiği (kaydet çubuğunda yazılır); satır eklenip silindiyse fark da sayılır */
const farkSayisi = (once: string, simdi: string) => {
  if (once === simdi) return 0;
  const [a, b] = [JSON.parse(once) as unknown[], JSON.parse(simdi) as unknown[]];
  if (a.length !== b.length) return Math.max(1, Math.abs(a.length - b.length));
  return a.filter((x, i) => JSON.stringify(x) !== JSON.stringify(b[i])).length;
};
function siralama(liste: HTMLElement, secici: string, yenile: () => void) {
  if (liste.dataset.siraKuruldu === '1') return;
  liste.dataset.siraKuruldu = '1';
  let tasinan: HTMLElement | undefined;
  function sirayiBildir() { yenile(); degistir(liste); }
  liste.querySelectorAll<HTMLElement>(secici).forEach((x) => { x.draggable = true; });
  liste.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-sira], [data-bolum-yukari], [data-bolum-asagi]');
    const satir = b?.closest(secici);
    if (!b || !satir) return;
    if (b.dataset.sira === 'yukari' || b.hasAttribute('data-bolum-yukari')) {
      if (satir.previousElementSibling?.matches(secici)) satir.previousElementSibling.before(satir);
    } else {
      if (satir.nextElementSibling?.matches(secici)) satir.nextElementSibling.after(satir);
    }
    sirayiBildir();
    b.focus();
  });
  liste.addEventListener('dragstart', (e) => {
    const hedef = e.target as Element;
    if (hedef.matches('input,select,textarea,button')) return;
    tasinan = hedef.closest<HTMLElement>(secici) ?? undefined;
    if (tasinan) e.dataTransfer?.setData('text/plain', 'sira');
  });
  liste.addEventListener('dragend', () => { tasinan = undefined; });
  liste.addEventListener('dragover', (e) => { if (tasinan) e.preventDefault(); });
  liste.addEventListener('drop', (e) => {
    const hedef = (e.target as Element).closest<HTMLElement>(secici);
    if (!tasinan || !hedef || hedef === tasinan) return;
    e.preventDefault();
    const r = hedef.getBoundingClientRect();
    if (e.clientY > r.top + r.height / 2) hedef.after(tasinan);
    else hedef.before(tasinan);
    tasinan = undefined;
    sirayiBildir();
  });
}
function siralayicilariKur(kok: ParentNode = document) {
  kok.querySelectorAll<HTMLElement>('[data-sirala]').forEach((el) => siralama(el, '[data-sira-satir]', () => {
    el.querySelectorAll('[data-sira-no]').forEach((x, i) => { x.textContent = String(i + 1); });
    const kaydet = el.closest('form')?.querySelector<HTMLElement>('[data-sira-kaydet]');
    if (kaydet) kaydet.hidden = false;
  }));
  kok.querySelectorAll<HTMLElement>('[data-bolum-siralayici]').forEach((el) => siralama(el, '[data-bolum-oge]', () => {
    el.querySelectorAll('[data-bolum-oge]').forEach((x, i) => {
      const sayi = String(i + 1);
      const sira = x.querySelector<HTMLInputElement>('[data-bolum-sira-girdi]');
      const no = x.querySelector('[data-bolum-no]');
      if (sira) sira.value = sayi;
      if (no) no.textContent = sayi;
    });
  }));
}

type AlanKontrolu = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
for (const form of formlar) {
  const bolumler = [...form.querySelectorAll<HTMLElement>('[data-bolum]')];
  const butonlar = [...form.querySelectorAll<HTMLButtonElement>('[data-sekme]')];
  const aktif = form.querySelector<HTMLInputElement>('[name="aktifBolum"]');
  const durum = form.querySelector<HTMLElement>('[data-kayit-durum]');
  const ilkDegerler = new WeakMap<AlanKontrolu, { value: string; checked: boolean; selectedIndex: number }>();
  const kontrolleriOku = (kapsam: ParentNode) =>
    [...kapsam.querySelectorAll<AlanKontrolu>('input[name]:not([name="aktifBolum"]), textarea[name], select[name]')]
      .filter((x) => !x.form || x.form === form);
  const ilkDegerKaydet = (kapsam: ParentNode) => {
    for (const x of kontrolleriOku(kapsam)) {
      ilkDegerler.set(x, {
        value: x.value,
        checked: x instanceof HTMLInputElement ? x.checked : false,
        selectedIndex: x instanceof HTMLSelectElement ? x.selectedIndex : 0,
      });
    }
  };
  ilkDegerKaydet(form);
  const dinamikKaplar = [...form.querySelectorAll<HTMLElement>('[data-sirala], [data-bolum-siralayici]')];
  const dinamikIlk = new Map(dinamikKaplar.map((el) => [el, el.innerHTML]));
  const onceki = alanOzeti(form);
  const oncekiBolumler = bolumler.map(alanOzeti);

  const kontrolDegistiMi = (x: AlanKontrolu) => {
    if (x instanceof HTMLInputElement && x.type === 'file') return (x.files?.length ?? 0) > 0;
    const ilk = ilkDegerler.get(x);
    if (x instanceof HTMLInputElement && (x.type === 'checkbox' || x.type === 'radio')) {
      return x.checked !== (ilk ? ilk.checked : x.defaultChecked);
    }
    if (x instanceof HTMLSelectElement) {
      const varsayilan = ilk ? ilk.selectedIndex : Math.max(0, [...x.options].findIndex((o) => o.defaultSelected));
      return x.selectedIndex !== varsayilan;
    }
    return x.value !== (ilk ? ilk.value : x.defaultValue);
  };
  const kontroluGeriAl = (x: AlanKontrolu) => {
    if (x instanceof HTMLInputElement && x.type === 'file') { x.value = ''; }
    else {
      const ilk = ilkDegerler.get(x);
      if (x instanceof HTMLInputElement && (x.type === 'checkbox' || x.type === 'radio')) x.checked = ilk ? ilk.checked : x.defaultChecked;
      else if (x instanceof HTMLSelectElement) x.selectedIndex = ilk ? ilk.selectedIndex : Math.max(0, [...x.options].findIndex((o) => o.defaultSelected));
      else x.value = ilk ? ilk.value : x.defaultValue;
    }
    x.setCustomValidity('');
    x.removeAttribute('aria-invalid');
  };
  const alanHataTemizle = (kap: Element | null) => {
    if (!kap) return;
    kap.classList.remove('is-hatali');
    kap.querySelector(':scope > .y-alan-hata')?.remove();
  };

  // Her bölüm kartının başlığına yalnızca değişiklik varken görünen "Bölümü geri al" düğmesi ekle
  const bolumGeriDugmeleri = bolumler.map((b) => {
    let btn = b.querySelector<HTMLButtonElement>('[data-bolum-geri]');
    if (!btn) {
      const bas = b.querySelector<HTMLElement>(':scope > .y-kart__bas');
      if (bas) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'y-bolum-geri';
        btn.dataset.bolumGeri = '';
        btn.hidden = true;
        btn.textContent = 'Bölümü geri al';
        bas.append(btn);
      }
    }
    return btn;
  });

  const alanVurgulariniGuncelle = () => {
    for (const kap of form.querySelectorAll<HTMLElement>('.y-alan, .mg-anahtar-kart')) {
      const kendi = kontrolleriOku(kap).filter((x) => x.closest('.y-alan, .mg-anahtar-kart') === kap && x.type !== 'hidden');
      if (!kendi.length) continue;
      const kirli = kendi.some(kontrolDegistiMi);
      kap.classList.toggle('is-degisti', kirli);
      if (kap.classList.contains('is-hatali') && kendi.every((x) => x.checkValidity())) {
        kendi.forEach((x) => x.removeAttribute('aria-invalid'));
        alanHataTemizle(kap);
      }
      if (kap.classList.contains('y-alan') && !kendi.some((x) => x.type === 'file' || x.type === 'radio')) {
        const etiket = kap.matches('label.y-alan') ? kap : kap.querySelector<HTMLElement>(':scope > label:not(.visually-hidden)');
        if (etiket) {
          let geri = etiket.querySelector<HTMLButtonElement>(':scope > [data-alan-geri]');
          if (kirli && !geri) {
            geri = document.createElement('button');
            geri.type = 'button';
            geri.className = 'y-alan-geri';
            geri.dataset.alanGeri = '';
            geri.textContent = 'Geri al';
            geri.setAttribute('aria-label', 'Bu alanı önceki değerine geri al');
            etiket.append(geri);
          } else if (!kirli && geri) {
            geri.remove();
          }
        }
      }
    }
    for (const satir of form.querySelectorAll<HTMLElement>('[data-bolum-oge]')) {
      const kirli = kontrolleriOku(satir).some(kontrolDegistiMi);
      satir.classList.toggle('is-degisti', kirli);
    }
    bolumler.forEach((b, i) => {
      const kirli = alanOzeti(b) !== oncekiBolumler[i];
      const id = b.dataset.bolum;
      if (id) {
        butonlar.filter((btn) => btn.dataset.sekme === id).forEach((btn) => btn.classList.toggle('is-degisti', kirli));
      }
      const geriBtn = bolumGeriDugmeleri[i];
      if (geriBtn) geriBtn.hidden = !kirli;
    });
  };

  const bolumuGeriAl = (bolum: ParentNode) => {
    for (const [kap, html] of dinamikIlk.entries()) {
      if (bolum === form || bolum.contains(kap)) {
        kap.innerHTML = html;
        delete kap.dataset.siraKuruldu;
        ilkDegerKaydet(kap);
      }
    }
    siralayicilariKur(bolum);
    for (const x of kontrolleriOku(bolum)) kontroluGeriAl(x);
    for (const h of bolum.querySelectorAll('.is-hatali')) alanHataTemizle(h);
  };

  const teyit = () => {
    const simdiki = alanOzeti(form);
    const degisti = simdiki !== onceki;
    if (degisti) degisenler.add(form);
    else degisenler.delete(form);
    alanVurgulariniGuncelle();
    if (durum) durum.textContent = degisti ? 'Kaydedilmemiş değişiklikler var' : '';
    form.dispatchEvent(new CustomEvent('y-kirli', { bubbles: true, detail: degisti ? farkSayisi(onceki, simdiki) : 0 }));
  };

  form.addEventListener('click', (e) => {
    const alanGeri = (e.target as Element).closest<HTMLElement>('[data-alan-geri]');
    if (alanGeri) {
      e.preventDefault();
      e.stopPropagation();
      const kap = alanGeri.closest<HTMLElement>('.y-alan, .mg-anahtar-kart');
      if (kap) {
        kontrolleriOku(kap).filter((x) => x.closest('.y-alan, .mg-anahtar-kart') === kap).forEach(kontroluGeriAl);
        alanHataTemizle(kap);
        form.dispatchEvent(new Event('input', { bubbles: true }));
        form.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    const bolumGeri = (e.target as Element).closest<HTMLElement>('[data-bolum-geri]');
    if (bolumGeri) {
      e.preventDefault();
      const b = bolumGeri.closest<HTMLElement>('[data-bolum]') ?? form;
      bolumuGeriAl(b);
      form.dispatchEvent(new Event('input', { bubbles: true }));
      form.dispatchEvent(new Event('change', { bubbles: true }));
      bildirim('Bölümdeki değişiklikler geri alındı.');
    }
  });

  form.addEventListener('y-vazgec', () => {
    bolumuGeriAl(form);
    degisenler.delete(form);
    form.dataset.geriAlindi = '1';
    form.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const ac = (id: string) => {
    if (!butonlar.some((b) => b.dataset.sekme === id)) return;
    bolumler.forEach((b) => { b.hidden = b.dataset.bolum !== id; });
    for (const b of butonlar) {
      b.setAttribute('aria-selected', String(b.dataset.sekme === id));
      b.tabIndex = b.dataset.sekme === id ? 0 : -1;
    }
    if (aktif) aktif.value = id;
    form.dispatchEvent(new CustomEvent('y-sekme-degisti', { detail: id }));
  };
  const secim = new URL(location.href).searchParams.get('bolum');
  if (secim) ac(secim);
  form.addEventListener('input', teyit);
  form.addEventListener('change', teyit);
  form.addEventListener('invalid', (e) => {
    const hedef = e.target as AlanKontrolu;
    const bolum = hedef.closest<HTMLElement>('[data-bolum]');
    if (bolum?.hidden && bolum.dataset.bolum) ac(bolum.dataset.bolum);
    const detay = hedef.closest('details');
    if (detay) detay.open = true;
    hedef.setAttribute('aria-invalid', 'true');
    const kap = hedef.closest<HTMLElement>('.y-alan');
    if (kap && hedef.validationMessage) {
      kap.classList.add('is-hatali');
      let not = kap.querySelector<HTMLElement>(':scope > .y-alan-hata');
      if (!not) {
        not = document.createElement('small');
        not.className = 'y-alan-hata';
        not.setAttribute('role', 'alert');
        kap.append(not);
      }
      not.textContent = hedef.validationMessage;
    }
  }, true);
  form.addEventListener('formdata', (e) => {
    if (form.dataset.onizlemeForm !== 'site') return;
    for (const [i, b] of bolumler.entries()) {
      if (b.dataset.bolum && alanOzeti(b) !== oncekiBolumler[i]) e.formData.append('degisen', b.dataset.bolum);
    }
  });
  form.addEventListener('submit', (e) => {
    if (e.defaultPrevented) return;
    gonderiliyor = true;
    if (durum) durum.textContent = 'Kaydediliyor…';
    const b = e.submitter;
    if (b) {
      b.setAttribute('aria-busy', 'true');
      b.textContent = 'Kaydediliyor…';
    }
  });
  form.querySelectorAll<HTMLElement>('[data-alan-ipucu]').forEach((alan) => {
    const kap = alan.closest('.y-alan');
    if (!kap || kap.querySelector('.y-help') || !alan.dataset.alanIpucu) return;
    const detay = document.createElement('details');
    detay.className = 'y-help';
    const baslik = document.createElement('summary');
    baslik.textContent = 'Alan yardımı';
    const p = document.createElement('p');
    p.textContent = alan.dataset.alanIpucu;
    detay.append(baslik, p);
    kap.append(detay);
  });
  butonlar.forEach((b, i) => {
    b.addEventListener('click', () => ac(b.dataset.sekme!));
    b.addEventListener('keydown', (e) => {
      const sayi = butonlar.length;
      const yon = e.key === 'ArrowRight' ? (i + 1) % sayi : e.key === 'ArrowLeft' ? (i + sayi - 1) % sayi : e.key === 'Home' ? 0 : e.key === 'End' ? sayi - 1 : -1;
      if (yon >= 0) { e.preventDefault(); butonlar[yon]?.click(); butonlar[yon]?.focus(); }
    });
  });
}
window.addEventListener('pagehide', () => { gonderiliyor = false; });

siralayicilariKur();
document.querySelectorAll<HTMLSelectElement>('[data-kargo-sablon]').forEach((sec) => {
  sec.addEventListener('change', () => {
    const ad = sec.form?.querySelector<HTMLInputElement>('[name="kargoFirma"]');
    const url = sec.form?.querySelector<HTMLInputElement>('[name="takipUrl"]');
    const secilen = sec.selectedOptions[0];
    if (!secilen?.value || !ad || !url) return;
    ad.value = secilen.dataset.ad ?? '';
    url.value = secilen.value;
    degistir(sec);
  });
});

/* ---------- Büyük fotoğrafları göndermeden önce küçült ----------
 * Canlı sunucu (Vercel) tek istekte en fazla ~4,5 MB kabul eder; telefon fotoğrafları çoğu zaman bundan büyüktür.
 * Fotoğraf tarayıcıda en uzun kenarı 2000 px olacak şekilde küçültülür (sunucu zaten 1600 px'e indirir, kalite kaybı olmaz). */
const KUCULTME_ESIGI = 900 * 1024;
const ISTEK_SINIRI = 4 * 1024 * 1024;
const kucultulebilir = (f: File) => ['image/jpeg', 'image/png', 'image/webp'].includes(f.type) && f.size > KUCULTME_ESIGI;
/** Alan WebP kabul ediyor mu? (Fiş/fatura alanları yalnız PDF/JPG/PNG kabul eder; oraya WebP gönderilmez.) */
const webpKabul = (input: HTMLInputElement) => {
  const kabul = input.accept.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return !kabul.length || kabul.some((t) => t === 'image/webp' || t === 'image/*' || t === '.webp');
};
async function gorselKucult(f: File, webp = true): Promise<File> {
  if (!kucultulebilir(f)) return f;
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const olcek = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const tuval = document.createElement('canvas');
    tuval.width = Math.max(1, Math.round(bmp.width * olcek));
    tuval.height = Math.max(1, Math.round(bmp.height * olcek));
    tuval.getContext('2d')!.drawImage(bmp, 0, 0, tuval.width, tuval.height);
    bmp.close();
    const blob = (r: string) => new Promise<Blob | null>((ok) => tuval.toBlob(ok, r, 0.88));
    // Saydam PNG'de arka plan kararmasın: önce WebP (saydamlığı korur), desteklenmiyorsa ya da alan WebP kabul etmiyorsa PNG/JPEG
    let sonuc = webp ? await blob('image/webp') : null;
    if (!sonuc || sonuc.type !== 'image/webp') sonuc = f.type === 'image/png' ? await blob('image/png') : await blob('image/jpeg');
    if (!sonuc || sonuc.size >= f.size) return f;
    const uzanti = sonuc.type === 'image/webp' ? '.webp' : sonuc.type === 'image/png' ? '.png' : '.jpg';
    return new File([sonuc], f.name.replace(/\.[^.]+$/, '') + uzanti, { type: sonuc.type, lastModified: f.lastModified });
  } catch {
    return f;
  }
}
document.addEventListener('change', async (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.dataset.kucultuldu) return;
  const dosyalar = [...(input.files ?? [])];
  if (!dosyalar.some(kucultulebilir)) { setTimeout(() => toplamKontrol(input)); return; }
  e.stopImmediatePropagation(); // asıl işleyiciler küçültülmüş dosyalarla tekrar çalışır
  input.form?.setAttribute('aria-busy', 'true');
  const webp = webpKabul(input);
  const yeni = await Promise.all(dosyalar.map((f) => gorselKucult(f, webp)));
  input.form?.removeAttribute('aria-busy');
  const dt = new DataTransfer();
  yeni.forEach((f) => dt.items.add(f));
  input.dataset.kucultuldu = '1';
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  delete input.dataset.kucultuldu;
  setTimeout(() => toplamKontrol(input));
}, true);
function toplamKontrol(input: HTMLInputElement) {
  const form = input.form;
  if (!form) return;
  const toplam = [...form.querySelectorAll<HTMLInputElement>('input[type="file"]')]
    .reduce((t, i) => t + [...(i.files ?? [])].reduce((a, f) => a + f.size, 0), 0);
  if (toplam > ISTEK_SINIRI) {
    input.setCustomValidity('Seçilen dosyalar birlikte çok büyük (en fazla 4 MB). Fotoğrafları birkaç seferde ekleyin.');
    input.reportValidity();
  } else if (input.validationMessage.startsWith('Seçilen dosyalar birlikte')) {
    input.setCustomValidity('');
  }
}

const dosyaUrl = new WeakMap<HTMLInputElement, string[]>();
const dosyaTurleri = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
document.querySelectorAll<HTMLInputElement>('[data-gorsel-sec]').forEach((input) => {
  const yukle = input.closest<HTMLElement>('[data-dosya-birak]');
  const galeri = input.form?.querySelector<HTMLElement>('[data-gorsel-onizleme]');
  const ana = input.form?.querySelector<HTMLInputElement>('[name="yeniAnaFoto"]');
  input.addEventListener('change', () => {
    if (ana) ana.value = '';
    dosyaUrl.get(input)?.forEach((url) => URL.revokeObjectURL(url));
    const dosyalar = [...(input.files ?? [])];
    const hatali = dosyalar.some((f) => !dosyaTurleri.has(f.type) || f.size > 12 * 1024 * 1024);
    input.setCustomValidity(hatali ? 'JPG, PNG, WebP veya GIF türünde, en fazla 12 MB boyutlu fotoğraflar seçin.' : '');
    if (hatali) input.reportValidity();
    const urller = hatali ? [] : dosyalar.map((f) => URL.createObjectURL(f));
    dosyaUrl.set(input, urller);
    if (galeri) galeri.replaceChildren(...urller.map((url, i) => {
      const img = document.createElement('img');
      img.src = url;
      img.alt = dosyalar[i]?.name ?? '';
      if (!ana) return img;
      const kart = document.createElement('div');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'y-icon-button';
      b.textContent = 'Ana fotoğraf yap';
      b.dataset.yeniAna = '';
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        ana.value = String(i + 1);
        galeri?.querySelectorAll('[data-yeni-ana]').forEach((el) => el.setAttribute('aria-pressed', String(el === b)));
        input.form?.querySelectorAll('.y-gorsel--ana').forEach((el) => el.classList.remove('y-gorsel--ana'));
        degistir(input);
      });
      kart.append(img, b);
      return kart;
    }));
    degistir(input);
  });
  yukle?.addEventListener('dragover', (e) => { e.preventDefault(); yukle.classList.add('is-drag'); });
  yukle?.addEventListener('dragleave', () => yukle.classList.remove('is-drag'));
  yukle?.addEventListener('drop', (e) => {
    e.preventDefault();
    yukle.classList.remove('is-drag');
    if (e.dataTransfer?.files.length) { input.files = e.dataTransfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); }
  });
});

const urunForm = document.querySelector<HTMLFormElement>('form[data-onizleme-form="urun"]');
if (urunForm) {
  const oncekiGirdi = urunForm.querySelector<HTMLInputElement>('[data-onceki-girdi]');
  const kampanyaGirdi = urunForm.querySelector<HTMLInputElement>('[data-kampanya-girdi]');
  oncekiGirdi?.addEventListener('input', () => {
    const fiyat = sayiCoz(String(new FormData(urunForm).get('fiyat') ?? '')) ?? 0;
    const onceki = sayiCoz(oncekiGirdi.value) ?? 0;
    if (kampanyaGirdi && onceki > fiyat) kampanyaGirdi.checked = true;
  });
  const duzenle = () => {
    const f = new FormData(urunForm);
    const adres = urunForm.querySelector('[data-url-onizleme]');
    const adKaynagi = [f.get('marka'), f.get('kisaAd') || f.get('ad')].join(' ').trim();
    if (adres && !urunForm.dataset.kayit) adres.textContent = '/urun/' + (adKaynagi ? kod(adKaynagi) : 'marka-urun-adi');
    const ozet = urunForm.querySelector('[data-indirim-onizleme]');
    if (ozet) {
      const fiyat = sayiCoz(String(f.get('fiyat') ?? '')) ?? 0;
      const onceki = sayiCoz(String(f.get('onceki_fiyat') ?? '')) ?? 0;
      const kampanyaAcik = Boolean(f.get('kampanya'));
      const oran = Math.min(50, Math.max(0, Number(f.get('sepetteIndirim'))));
      const parcalar: string[] = [];
      if (kampanyaAcik && onceki > fiyat && fiyat > 0) {
        const yuzde = Math.round(((onceki - fiyat) / onceki) * 100);
        parcalar.push(`İndirimli görünüm: ${formatTL(onceki)} → ${formatTL(fiyat)} (%${yuzde} indirim · ${formatTL(onceki - fiyat)} tasarruf)`);
      }
      if (fiyat > 0 && oran > 0) parcalar.push('Sepette ' + formatTL(sepetteFiyat(fiyat, oran)));
      ozet.textContent = parcalar.join(' · ');
    }
  };
  urunForm.addEventListener('input', duzenle);
  duzenle();
}

const setForm = document.querySelector<HTMLFormElement>('form[data-onizleme-form="set"]');
if (setForm) {
  const tip = setForm.querySelector<HTMLSelectElement>('[name="fiyat_tip"]');
  const hedef = setForm.querySelector<HTMLElement>('[data-kalem-hedef]');
  const ozet = setForm.querySelector<HTMLOutputElement>('[data-set-toplam]');
  function hesaplaSet() {
    if (hedef) hedef.hidden = tip?.value !== 'kalem';
    const f = new FormData(setForm!);
    const kutular = [...setForm!.querySelectorAll<HTMLInputElement>('[data-set-urun-kutu]:checked')];
    const secilenler = [...setForm!.querySelectorAll<HTMLSelectElement>('[name="kalem_urun"]')];
    const deger = Math.round(sayiCoz(String(f.get('deger') ?? '')) ?? NaN);
    const sonKalemId = kutular.at(-1)?.value ?? secilenler.filter((x) => x.value).at(-1)?.value ?? '';
    const hedefId = String(f.get('kalem_hedef') || sonKalemId);
    const satirlar = kutular.length
      ? kutular.flatMap((kutu) => {
          const birim = Number(kutu.dataset.fiyat);
          const adet = Math.max(1, Number(f.get('kalem_adet_' + kutu.value)) || 1);
          if (!kutu.value || !Number.isFinite(birim)) return [];
          return [{ adet, birim, tekilSepetFiyati: Number(kutu.dataset.tekilSepet ?? birim), indirimliBirim: tip?.value === 'kalem' && kutu.value === hedefId ? birim - Math.round(birim * deger / 100) : undefined }];
        })
      : (() => {
          const adetler = f.getAll('kalem_adet');
          return secilenler.flatMap((x, i) => {
            const birim = Number(x.selectedOptions[0]?.dataset.fiyat);
            const adet = Number(adetler[i]) || 1;
            if (!x.value || !Number.isFinite(birim)) return [];
            return [{ adet, birim, indirimliBirim: tip?.value === 'kalem' && x.value === hedefId ? birim - Math.round(birim * deger / 100) : undefined }];
          });
        })();
    const fiyatlama = tip?.value === 'kalem' ? { tip: 'kalem' as const }
      : tip?.value === 'sabit' ? { tip: 'sabit' as const, fiyat: deger } : { tip: 'yuzde' as const, oran: deger };
    const { ayriAyri, fiyat, kazanc } = setToplamlari(satirlar, fiyatlama);
    if (ozet) ozet.textContent = satirlar.length >= 2 && Number.isFinite(fiyat) ?
      'Ayrı ayrı ' + formatTL(ayriAyri) + ' · Set ' + formatTL(fiyat) + (fiyat > ayriAyri ? ' · Set ' + formatTL(fiyat - ayriAyri) + ' daha pahalı' : ' · Tasarruf ' + formatTL(kazanc)) : 'Hesap için en az iki ürün seçin.';
  }
  setForm.addEventListener('input', hesaplaSet);
  setForm.addEventListener('change', hesaplaSet);
  hesaplaSet();
}

const panel = document.querySelector<HTMLElement>('[data-onizleme]');
const onizlemeFormu = document.querySelector<HTMLFormElement>('form[data-onizleme-form]');
const acma = document.querySelector<HTMLButtonElement>('[data-onizleme-ac]');
if (panel && onizlemeFormu && acma) {
  const duzen = panel.closest('[data-editor-duzen]');
  const iframe = panel.querySelector('iframe')!;
  const sahne = panel.querySelector<HTMLElement>('[data-onizleme-sahne]')!;
  const mesaj = panel.querySelector<HTMLElement>('[data-onizleme-mesaj]')!;
  const genislet = panel.querySelector<HTMLButtonElement>('[data-onizleme-genis]')!;
  const odak = panel.querySelector<HTMLButtonElement>('[data-onizleme-odak]')!;
  const hedefler: Record<string, string> = {
    marka: '.urun-eyebrow', ad: '.urun-ad', kisaAd: '.kirinti li:last-child', ozet: '.urun-deger',
    kategori: '.kirinti', fiyat: '.urun-fiyat', sepetteIndirim: '.urun-fiyat', kampanyaEtiket: '.urun-fiyat',
    stok: '.stok, .stok-yok, .satin-al', galeri: '.urun-galeri-kap', rozetler: '.urun-guven-satir',
    ozellikler: '.urun-bilgi', faydalar: '.faydalar', pisirme: '.pisirme-panel',
    teknik: '.teknik-tablo', kutu: '[aria-label="Teknik bilgiler"]', sss: '#sss, [aria-labelledby="urun-sss"], [aria-labelledby="sss-baslik"]',
    site_hero: '[data-vitrin], .vitrin-banner',
    site_firsatlar: '#firsatlar',
    site_guven: 'section.guven',
    site_kategoriler: '.kategori-bolum',
    site_oneCikanlar: '#one-cikanlar, #cok-satanlar, #butceye-uygun',
    site_setler: '.set-vitrini',
    site_amiralHikaye: '.amiral',
    site_nedenBiz: '[aria-labelledby="neden-baslik"]',
    site_sss: '#sss, [aria-labelledby="sss-baslik"]',
    site_duyurular: '[data-duyuru]',
    site_kampanya: '.vitrin-duyuru',
    site_fiyat: '.vitrin-banner__fiyat, .fiyat-kutu, .urun-kart',
    site_iletisim: '#footer, .site-footer',
    site_tadilat: '.tadilat-kart',
  };
  const siteAlanHedefi = (el: Element): string => {
    const oge = el.closest<HTMLElement>('[data-bolum-oge]');
    if (oge) {
      const kod = oge.querySelector<HTMLInputElement>('input[name="bolum_kod"]')?.value ?? '';
      return hedefler['site_' + kod] ?? '';
    }
    const ad = (el as HTMLInputElement).name || '';
    if (/^hero/.test(ad)) return hedefler.site_hero!;
    if (ad === 'oneCikanlarBaslik') return hedefler.site_oneCikanlar!;
    if (ad === 'setlerBaslik') return hedefler.site_setler!;
    if (ad === 'duyurular') return hedefler.site_duyurular!;
    if (/^vitrin/.test(ad)) return hedefler.site_kampanya!;
    if (/^(fiyatSunumu|taksit|cokSatanEsik|indirimReferansGun)/.test(ad)) return hedefler.site_fiyat!;
    if (/^tadilat_/.test(ad)) return hedefler.site_tadilat!;
    if (/^sss_/.test(ad)) return hedefler.site_sss!;
    if (/^(telefon|eposta|kurumsalEposta|calismaSaatleri|ad|slogan|url|sosyal_)/.test(ad)) return hedefler.site_iletisim!;
    return '';
  };
  let odakSecici = '';
  let en = 1280;
  let zamanlayici: number | undefined;
  let istek: AbortController | undefined;
  let boyutIzle: ResizeObserver | undefined;
  function odagiYenile() {
    const belge = iframe.contentDocument;
    const isaret = belge?.querySelector<HTMLElement>('[data-y-preview-focus]');
    if (isaret) {
      isaret.style.removeProperty('outline');
      isaret.style.removeProperty('outline-offset');
      isaret.removeAttribute('data-y-preview-focus');
    }
    const hedef = odakSecici && belge?.querySelector<HTMLElement>(odakSecici);
    odak.hidden = !hedef;
    const bilgi = panel?.querySelector<HTMLElement>('[data-onizleme-eksik]');
    if (bilgi) bilgi.hidden = !odakSecici || !!hedef;
    if (!hedef) return;
    hedef.setAttribute('data-y-preview-focus', '');
    hedef.style.outline = '2.5px solid #f97316';
    hedef.style.outlineOffset = '3px';
  }

  function olcek() {
    const oran = Math.min(1, sahne.clientWidth / en);
    iframe.style.width = en + 'px';
    const belge = iframe.contentDocument;
    const h = Math.max(680, belge?.body?.scrollHeight ?? 0, belge?.documentElement?.scrollHeight ?? 0);
    iframe.style.height = h + 'px';
    iframe.style.transform = 'translateX(-50%) scale(' + oran + ')';
    sahne.style.height = Math.round(h * oran) + 'px';
  }
  new ResizeObserver(olcek).observe(sahne);
  iframe.addEventListener('load', () => {
    boyutIzle?.disconnect();
    const belge = iframe.contentDocument;
    if (!belge?.body) return;
    belge.addEventListener('click', (e) => {
      if ((e.target as Element).closest('a, button')) e.preventDefault();
    });
    iframe.style.height = '680px';
    for (const img of belge.images) img.loading = 'eager';
    boyutIzle = new ResizeObserver(olcek);
    boyutIzle.observe(belge.body);
    olcek();
    odagiYenile();
  });
  onizlemeFormu.addEventListener('focusin', (e) => {
    const t = e.target as Element;
    const alan = t.closest<HTMLElement>('[data-hedef-eleman]');
    odakSecici = (alan ? hedefler[alan.dataset.hedefEleman ?? ''] : undefined)
      ?? (panel.dataset.onizleme === 'site' ? siteAlanHedefi(t) : '') ?? '';
    if (!panel.hidden) odagiYenile();
  });
  odak.addEventListener('click', () => {
    const hedef = iframe.contentDocument?.querySelector<HTMLElement>('[data-y-preview-focus]');
    if (!hedef) return;
    const oran = Math.min(1, sahne.clientWidth / en);
    window.scrollTo({ top: window.scrollY + iframe.getBoundingClientRect().top + hedef.getBoundingClientRect().top * oran - 150 });
  });
  function iste() {
    if (!panel || !onizlemeFormu || panel.hidden) return;
    window.clearTimeout(zamanlayici);
    istek?.abort();
    zamanlayici = window.setTimeout(async () => {
      if (!panel || !onizlemeFormu || panel.hidden) return;
      const controller = new AbortController();
      istek = controller;
      const f = new FormData(onizlemeFormu);
      f.set('_tur', panel.dataset.onizleme ?? '');
      f.set('_id', panel.dataset.kayit ?? '');
      for (const input of onizlemeFormu.querySelectorAll<HTMLInputElement>('input[type="file"]')) {
        f.delete(input.name);
        for (const url of dosyaUrl.get(input) ?? []) f.append('_gorsel', url);
      }
      try {
        const response = await fetch('/yonetim/onizleme', { method: 'POST', body: f, signal: controller.signal });
        if (!response.ok || response.redirected) throw new Error();
        const html = await response.text();
        if (controller.signal.aborted) return;
        const belge = new DOMParser().parseFromString(html, 'text/html');
        belge.querySelectorAll('script').forEach((el) => el.remove());
        const bolum = f.get('aktifBolum');
        const hedef = bolum === 'iletisim' ? belge.querySelector('footer') : bolum === 'sss' ? belge.querySelector('#sss-baslik')?.closest('section') : undefined;
        if (hedef && belge.body.contains(hedef)) {
          const main = belge.querySelector('main');
          if (main && !main.contains(hedef)) { main.replaceChildren(); }
          else if (main) { main.replaceChildren(hedef); }
        }
        iframe.srcdoc = '<!doctype html>' + belge.documentElement.outerHTML;
        mesaj.textContent = decodeURIComponent(response.headers.get('X-Preview-Note') ?? '');
      } catch {
        if (!controller.signal.aborted) mesaj.textContent = 'Önizleme yüklenemedi. Tekrar açarak yeniden deneyin.';
      }
    }, 230);
  }

  acma.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    duzen?.classList.toggle('is-preview', !panel.hidden);
    acma.setAttribute('aria-expanded', String(!panel.hidden));
    acma.textContent = panel.hidden ? 'Önizle' : 'Önizlemeyi kapat';
    if (panel.hidden) { istek?.abort(); window.clearTimeout(zamanlayici); }
    else { mesaj.textContent = 'Yükleniyor…'; iste(); }
  });
  genislet.addEventListener('click', () => {
    const aktif = duzen?.classList.toggle('is-wide') ?? false;
    genislet.setAttribute('aria-pressed', String(aktif));
    genislet.textContent = aktif ? 'Yan yana' : 'Genişlet';
  });
  const ekranlar = [...panel.querySelectorAll<HTMLButtonElement>('[data-ekran]')];
  ekranlar.forEach((b) => b.addEventListener('click', () => {
    en = b.dataset.ekran === 'mobil' ? 390 : 1280;
    ekranlar.forEach((el) => el.setAttribute('aria-pressed', String(el === b)));
    iframe.style.height = '680px';
    olcek();
  }));
  onizlemeFormu.addEventListener('input', iste);
  onizlemeFormu.addEventListener('change', iste);
  onizlemeFormu.addEventListener('y-sekme-degisti', iste);
}

/* ---------- Anında tepki: basılan düğme ve üstte akan çizgi ----------
 * Sunucu yanıtı gelene kadar düğme "basıldı" görünür ve ikinci kez gönderilmez (çift kayıt olmaz);
 * sayfa değişirken ekranın üstünde ince altın çizgi akar. İndirme gibi sayfanın değişmediği
 * durumlarda birkaç saniye sonra kendiliğinden kapanır; geri tuşuyla dönülünce sıfırlanır. */
const yukleme = document.createElement('div');
yukleme.className = 'y-yukleme';
yukleme.setAttribute('aria-hidden', 'true');
document.body.append(yukleme);
let yuklemeZamani = 0;
function yuklemeBitti() {
  delete root.dataset.yYukleniyor;
  clearTimeout(yuklemeZamani);
  document.querySelectorAll('[data-y-basildi]').forEach((b) => { b.removeAttribute('data-y-basildi'); b.removeAttribute('aria-busy'); });
  document.querySelectorAll<HTMLFormElement>('form[data-y-gonderiliyor]').forEach((f) => { delete f.dataset.yGonderiliyor; });
}
function yuklemeBasla(sure: number) {
  root.dataset.yYukleniyor = '1';
  clearTimeout(yuklemeZamani);
  yuklemeZamani = window.setTimeout(yuklemeBitti, sure);
}
window.addEventListener('pageshow', yuklemeBitti);
/* Dosya indiren adresler: sayfa yerinde kalır, çizgi kısa sürede kapanır */
const indirmeAdresi = (u: URL) => /^\/yonetim\/(finans\/(rapor|belge|etiket|fatura-dosya)|yedek)$/.test(u.pathname) && !/[?&](goster|onizle)=1/.test(u.search);
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || !/^https?:$/.test(u.protocol)) return;
  if (u.pathname === location.pathname && u.search === location.search) return; // aynı sayfa / sayfa içi bağlantı
  if (degisenler.size && !gonderiliyor) return; // "kaydedilmemiş değişiklik" uyarısı çıkacak
  yuklemeBasla(indirmeAdresi(u) ? 3000 : 20000);
});
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (e.defaultPrevented || form.method === 'dialog') return;
  const b = (e as SubmitEvent).submitter as HTMLButtonElement | HTMLInputElement | null;
  if ((b?.getAttribute('formtarget') ?? form.target) === '_blank') return;
  if (form.dataset.yGonderiliyor) { e.preventDefault(); return; } // çift tıklama: ikinci gönderim yok
  form.dataset.yGonderiliyor = '1';
  if (b) { b.setAttribute('aria-busy', 'true'); b.dataset.yBasildi = ''; }
  const indirme = form.hasAttribute('data-indirme') || indirmeAdresi(new URL(b?.formAction || form.action, location.href));
  yuklemeBasla(indirme ? 5000 : 30000);
});

/* ---------- Küçük bildirimler ---------- */
/* ---------- Kendiliğinden uygulanan liste süzgeçleri (V2 · süzgeç düzeni) ----------
 * form[data-oto-suz]: açılır liste ya da kanal düğmesi değişince form gönderilir; arama kutusunda Enter yeter.
 * Süzgeç değiştiğinde eski sayfa numarası temizlenir (1. sayfadan başlar; boyut/durum/sıra korunur). */
const sayfaSifirla = (form: HTMLFormElement) => {
  form.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="sayfa"]').forEach((x) => x.remove());
};
document.addEventListener('change', (e) => {
  const alan = e.target as HTMLInputElement | HTMLSelectElement;
  const form = alan.form;
  if (!form?.matches('[data-oto-suz]') || alan.closest('.y-suz-cekmece') || alan.type === 'date' || alan.type === 'search' || alan.type === 'text') return;
  sayfaSifirla(form);
  form.setAttribute('aria-busy', 'true');
  form.requestSubmit();
});
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (form instanceof HTMLFormElement && form.matches('[data-oto-suz]')) sayfaSifirla(form);
});

/* Süzgeç çekmecesi (V2 · süzgeç düzeni; Shopify ürün listesi: “Süzgeçler” + “Sırala” + açık süzgeç etiketleri; Linear süzgeç menüsü):
 * satırda yalnız arama, “Süzgeçler” ve “Sırala” kalır. Kanal, kategori, tarih, onay kutuları ve diğer seçimler çekmecededir
 * (masaüstünde sağdan, telefonda alttan bottom-sheet) ve “Uygula” ile birlikte uygulanır. Açık süzgeçler satırda tek dokunuşla
 * kaldırılan etiketlerdir. Çekmece formun İÇİNDEDİR: alan adları, adres parametreleri ve gönderim değişmez. */
const SIRA_SECICI = ':scope > select:is([name="sira"], [aria-label*="ırala" i])';
for (const form of document.querySelectorAll<HTMLFormElement>('form[data-oto-suz]')) {
  // Ürün ve kanal seçicileri grafiğin bağlamıdır. İlk seçenek bir temizleme işlemi değildir.
  if (form.hasAttribute('data-gorunum-secimi')) continue;
  const ara = form.querySelector<HTMLInputElement>(':scope > input[type="search"]');
  const sira = form.querySelector<HTMLSelectElement>(SIRA_SECICI);
  const tasinacak = [...form.querySelectorAll<HTMLElement>(':scope > :is(select, details, a, .y-link, .y-kanal-sec, label.y-secim)')].filter((x) =>
    x !== sira && (!x.matches('a, .y-link') || x.hasAttribute('data-suz-sifirla') || /temizle|sıfırla/i.test(x.textContent ?? '')));
  const etiketi = (x: Element) => x.getAttribute('aria-label') ?? x.querySelector('summary')?.textContent?.trim() ?? x.textContent?.trim() ?? '';
  const ikon = (ad: string, b = 17) => `<svg width="${b}" height="${b}" aria-hidden="true"><use href="#i-${ad}"></use></svg>`;
  const gonder = () => { sayfaSifirla(form); form.setAttribute('aria-busy', 'true'); form.requestSubmit(); };

  // Çekmecesiz tek satırlık süzgeç formları (yalnız arama veya yalnız satır içi seçim): yine ortak aktif süzgeç etiketleri üretir
  if (!ara || !tasinacak.some((x) => x.matches('select, details, .y-kanal-sec, label.y-secim'))) {
    type AcikBasit = { metin: string; kaldir: () => void };
    const acikBasit: AcikBasit[] = [];
    if (ara?.value.trim()) acikBasit.push({ metin: 'Arama: ' + ara.value.trim(), kaldir: () => { ara.value = ''; } });
    for (const s of form.querySelectorAll<HTMLSelectElement>('select[name]')) {
      if (s === sira) continue;
      const baslik = s.getAttribute('aria-label') ?? s.closest('label')?.childNodes[0]?.textContent?.trim() ?? s.name;
      if (s.selectedIndex > 0 && !s.options[s.selectedIndex]?.hasAttribute('data-sekmede')) {
        acikBasit.push({ metin: `${baslik}: ${s.options[s.selectedIndex].text}`, kaldir: () => { s.selectedIndex = 0; } });
      }
    }
    for (const k of form.querySelectorAll<HTMLInputElement>('label.y-secim input[type="checkbox"]')) {
      if (k.checked) acikBasit.push({ metin: k.closest('label')?.textContent?.trim() || k.name, kaldir: () => { k.checked = false; } });
    }
    const sonuc = form.querySelector<HTMLElement>(':scope > [data-suz-sonuc]');
    if (acikBasit.length) {
      form.querySelectorAll<HTMLElement>(':scope > [data-suz-sifirla]').forEach((el) => el.hidden = true);
      const etiketler = document.createElement('div'); etiketler.className = 'y-suz-etiketler';
      for (const a of acikBasit) {
        const e = document.createElement('button'); e.type = 'button'; e.className = 'y-suz-etiket';
        e.innerHTML = `<span></span>${ikon('carpi-daire', 14)}`; e.querySelector('span')!.textContent = a.metin; e.setAttribute('aria-label', a.metin + ' süzgecini kaldır');
        e.addEventListener('click', () => { a.kaldir(); gonder(); });
        etiketler.append(e);
      }
      const hepsi = document.createElement('button'); hepsi.type = 'button'; hepsi.className = 'y-link y-suz-hepsi'; hepsi.textContent = 'Temizle';
      hepsi.addEventListener('click', () => { for (const a of acikBasit) a.kaldir(); gonder(); });
      etiketler.append(hepsi);
      if (sonuc) etiketler.append(sonuc);
      form.append(etiketler);
    }
    continue;
  }

  const cekmece = document.createElement('dialog');
  cekmece.className = 'y-cekmece y-suz-cekmece';
  const baslikId = 'suz-' + Math.random().toString(36).slice(2, 8);
  cekmece.setAttribute('aria-labelledby', baslikId);
  cekmece.innerHTML = `<header><div><h2 id="${baslikId}" tabindex="-1">Süzgeçler</h2><small>Seçimler “Uygula” ile listeye yansır</small></div><button type="button" class="y-icon-button" data-suz-kapat aria-label="Kapat">${ikon('carpi-daire', 20)}</button></header><div class="y-suz-govde"></div><footer><button type="button" class="btn btn--cizgi" data-suz-temizle>Temizle</button><button type="submit" class="btn btn--sepet">Uygula</button></footer>`;
  const govde = cekmece.querySelector<HTMLElement>('.y-suz-govde')!;
  for (const x of tasinacak) {
    if (x.matches('a, .y-link')) { x.remove(); continue; } // “Filtreleri temizle” bağlantısı yerine çekmecedeki Temizle ve “Tümünü temizle” var
    const bolum = document.createElement('div'); bolum.className = 'y-suz-bolum';
    if (x instanceof HTMLSelectElement) {
      const l = document.createElement('label'); l.className = 'y-alan'; l.append(document.createTextNode(x.getAttribute('aria-label') ?? ''), x); bolum.append(l);
    } else if (x.matches('label.y-secim')) {
      bolum.append(x);
    } else if (x.matches('.y-kanal-sec')) {
      const b = document.createElement('strong'); b.className = 'y-suz-bolum__baslik'; b.textContent = x.getAttribute('aria-label') || 'Satış kanalı'; bolum.append(b, x);
    } else if (x instanceof HTMLDetailsElement) {
      const b = document.createElement('strong'); b.className = 'y-suz-bolum__baslik'; b.textContent = /Görünüm/.test(etiketi(x)) ? 'Görünüm' : 'Tarih aralığı';
      const ic = x.querySelector<HTMLElement>(':scope > div');
      if (ic?.querySelector('input[type="date"]')) ic.querySelectorAll('button[type="submit"], a.y-link').forEach(el => el.remove());
      bolum.append(b, ...(ic ? [...ic.childNodes] : [])); x.remove();
    }
    govde.append(bolum);
  }
  form.append(cekmece);
  // Açık süzgeçler
  type Acik = { metin: string; kaldir: () => void };
  const acik: Acik[] = [];
  // Durum sekmesinde zaten seçili görünen değer (data-sekmede) ikinci kez süzgeç etiketi olmaz
  for (const s of govde.querySelectorAll('select')) if (s.selectedIndex > 0 && !s.options[s.selectedIndex]?.hasAttribute('data-sekmede')) acik.push({ metin: `${s.getAttribute('aria-label') || 'Filtre'}: ${s.options[s.selectedIndex].text}`, kaldir: () => { s.selectedIndex = 0; } });
  for (const g of govde.querySelectorAll<HTMLElement>('.y-kanal-sec')) {
    const r = [...g.querySelectorAll<HTMLInputElement>('input[type="radio"]')]; const k = r.findIndex((x) => x.checked);
    if (k > 0) { const l = r[k].closest('label')?.cloneNode(true) as HTMLElement | undefined; l?.querySelector('.y-kanal-logo')?.remove(); acik.push({ metin: `Kanal: ${l?.textContent?.trim() || r[k].value}`, kaldir: () => { r[0].checked = true; } }); }
  }
  for (const k of govde.querySelectorAll<HTMLInputElement>('label.y-secim input[type="checkbox"]')) {
    if (k.checked) acik.push({ metin: (k.closest('label')?.textContent ?? '').trim() || k.name, kaldir: () => { k.checked = false; } });
  }
  if (ara.value.trim()) acik.push({ metin: 'Arama: ' + ara.value.trim(), kaldir: () => { ara.value = ''; } });
  const tarihler = [...govde.querySelectorAll<HTMLInputElement>('input[type="date"]')];
  if (tarihler.some((x) => x.value)) acik.push({ metin: `Tarih: ${tarihler.map((x) => x.value.split('-').reverse().join('.') || '…').join(' – ')}`, kaldir: () => { for (const x of tarihler) x.value = ''; } });
  const temizle = () => {
    ara.value = '';
    for (const s of govde.querySelectorAll('select')) s.selectedIndex = 0;
    for (const g of govde.querySelectorAll('.y-kanal-sec')) { const r = g.querySelector<HTMLInputElement>('input[type="radio"]'); if (r) r.checked = true; }
    for (const k of govde.querySelectorAll<HTMLInputElement>('label.y-secim input[type="checkbox"]')) k.checked = false;
    for (const x of govde.querySelectorAll<HTMLInputElement>('input:not([type="hidden"], [type="radio"], [type="checkbox"])')) x.value = '';
  };
  // Satır: Süzgeçler (+ sayı) ve Sırala
  const dugme = document.createElement('button');
  dugme.type = 'button'; dugme.className = 'btn btn--cizgi y-suz-ac'; dugme.setAttribute('aria-haspopup', 'dialog');
  dugme.setAttribute('aria-label', acik.length ? `Süzgeçler, ${acik.length} açık` : 'Süzgeçler');
  dugme.innerHTML = `${ikon('ayarlar-cubuk')}<span>Süzgeçler</span>` + (acik.length ? `<b aria-label="${acik.length} açık süzgeç">${acik.length}</b>` : '');
  ara.after(dugme);
  let son: Element = dugme;
  if (sira) {
    const menu = document.createElement('details'); menu.className = 'y-tarih y-sirala';
    const secili = sira.options[sira.selectedIndex]?.text ?? '';
    menu.innerHTML = `<summary class="btn btn--cizgi" title="Sıralama: ${secili.replace(/"/g, '')}" aria-label="Sırala: ${secili.replace(/"/g, '')}">${ikon('degistir')}<span>Sırala</span>${sira.selectedIndex > 0 ? '<i aria-hidden="true"></i>' : ''}</summary><div role="menu" aria-label="Sıralama"></div>`;
    const liste = menu.querySelector('div')!;
    [...sira.options].forEach((o, n) => {
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(n === sira.selectedIndex)); b.textContent = o.text;
      b.addEventListener('click', () => { sira.selectedIndex = n; menu.open = false; gonder(); });
      liste.append(b);
    });
    sira.hidden = true; sira.tabIndex = -1;
    dugme.after(menu); son = menu;
  }
  const sonuc = form.querySelector<HTMLElement>(':scope > [data-suz-sonuc]');
  if (acik.length || sonuc) {
    const etiketler = document.createElement('div'); etiketler.className = 'y-suz-etiketler';
    for (const a of acik) {
      const e = document.createElement('button'); e.type = 'button'; e.className = 'y-suz-etiket';
      e.innerHTML = `<span></span>${ikon('carpi-daire', 14)}`; e.querySelector('span')!.textContent = a.metin; e.setAttribute('aria-label', a.metin + ' süzgecini kaldır');
      e.addEventListener('click', () => { a.kaldir(); gonder(); });
      etiketler.append(e);
    }
    if (acik.length) {
      const hepsi = document.createElement('button'); hepsi.type = 'button'; hepsi.className = 'y-link y-suz-hepsi'; hepsi.textContent = 'Temizle';
      hepsi.addEventListener('click', () => { temizle(); gonder(); });
      etiketler.append(hepsi);
    }
    // Sonuç sayısı ("104 / 212 kayıt") etiket satırının sağında; ayrı uyarı şeridi yok
    if (sonuc) etiketler.append(sonuc);
    son.after(etiketler);
  }
  form.classList.add('y-suz-hazir');
  let oncekiArama = ara.value;
  dugme.addEventListener('click', () => { oncekiArama = ara.value; cekmece.showModal(); cekmece.querySelector<HTMLElement>('h2')?.focus(); });
  cekmece.querySelector('[data-suz-kapat]')?.addEventListener('click', () => cekmece.close());
  cekmece.addEventListener('click', (e) => { if (e.target === cekmece) cekmece.close(); });
  // Kapatılan çekmecenin uygulanmamış seçimlerini sonraki arama veya sıralamaya taşıma.
  cekmece.addEventListener('close', () => {
    ara.value = oncekiArama;
    for (const s of govde.querySelectorAll('select')) s.selectedIndex = Math.max(0, [...s.options].findIndex(o => o.defaultSelected));
    for (const x of govde.querySelectorAll('input')) {
      if (x.type === 'radio' || x.type === 'checkbox') x.checked = x.defaultChecked;
      else x.value = x.defaultValue;
    }
    dugme.focus();
  });
  cekmece.querySelector('[data-suz-temizle]')?.addEventListener('click', temizle);
}

/* Telefonda sekmeler tek açılır liste (“Tüm ürünler (15) ▾”): her nav.y-filtreler için kendiliğinden kurulur.
 * Sayfa kendi listesini zaten veriyorsa (.y-sekme-sec) dokunulmaz. Seçim, sekme bağlantısının adresine gider. */
for (const nav of document.querySelectorAll<HTMLElement>('main :is(nav.y-filtreler, .y-sekme-cizgi, nav[data-sekme-sec])')) {
  if (nav.parentElement?.querySelector(':scope > .y-sekme-sec') || nav.previousElementSibling?.matches('.y-sekme-sec')) continue;
  const dugmeler = [...nav.querySelectorAll<HTMLButtonElement>(':scope > button')];
  if (dugmeler.length >= 2) {
    // Düğme sekmeler (sayfa içi süzgeç): listeden seçim aynı düğmeye basar
    const etiket = document.createElement('label'); etiket.className = 'y-sekme-sec';
    const sec = document.createElement('select'); sec.className = 'y-girdi'; sec.setAttribute('aria-label', nav.getAttribute('aria-label') ?? 'Görünüm');
    const yenile = () => { sec.replaceChildren(...dugmeler.map((d, n) => new Option((d.textContent ?? '').replace(/\s+/g, ' ').trim(), String(n), false, d.getAttribute('aria-pressed') === 'true' || d.getAttribute('aria-current') === 'true'))); };
    yenile(); sec.addEventListener('change', () => { dugmeler[Number(sec.value)]?.click(); yenile(); });
    for (const d of dugmeler) d.addEventListener('click', () => setTimeout(yenile));
    etiket.append(sec); nav.before(etiket);
    continue;
  }
  const baglantilar = [...nav.querySelectorAll<HTMLAnchorElement>('a[href]')];
  if (baglantilar.length < 2) continue;
  const etiket = document.createElement('label'); etiket.className = 'y-sekme-sec';
  const sec = document.createElement('select'); sec.className = 'y-girdi'; sec.setAttribute('aria-label', nav.getAttribute('aria-label') ?? 'Görünüm');
  for (const a of baglantilar) {
    const ad = (a.querySelector('span:not(.y-kanal-logo)')?.textContent ?? a.textContent ?? '').replace(/\s+/g, ' ').trim();
    const sayi = a.querySelector('b')?.textContent?.trim();
    sec.append(new Option(sayi ? `${ad} (${sayi})` : ad, a.href, false, a.getAttribute('aria-current') === 'page' || a.getAttribute('aria-current') === 'true'));
  }
  sec.addEventListener('change', () => { location.href = sec.value; });
  etiket.append(sec); nav.before(etiket);
}

/* Sayfa içinde sıralayan açılır listeler ([data-sirala-menu]) simgeli “Sırala” menüsüne döner; seçim aynı listeye yazılır ve
 * “change” olayı gönderilir (sayfanın kendi sıralama kodu çalışır). Liste gizli kalır, değer kaybolmaz. */
for (const sec of document.querySelectorAll<HTMLSelectElement>('select[data-sirala-menu]')) {
  if (sec.closest('form[data-oto-suz]')) continue;
  const menu = document.createElement('details'); menu.className = 'y-tarih y-sirala';
  const ozet = () => sec.options[sec.selectedIndex]?.text ?? '';
  menu.innerHTML = `<summary class="btn btn--cizgi"><svg width="17" height="17" aria-hidden="true"><use href="#i-degistir"></use></svg><span>Sırala</span></summary><div role="menu" aria-label="Sıralama"></div>`;
  const ust = menu.querySelector('summary')!;
  const isaret = () => { ust.setAttribute('aria-label', 'Sırala: ' + ozet()); ust.title = 'Sıralama: ' + ozet(); ust.querySelector('i')?.remove(); if (sec.selectedIndex > 0) { const i = document.createElement('i'); i.setAttribute('aria-hidden', 'true'); ust.append(i); } };
  const liste = menu.querySelector('div')!;
  const ciz = () => liste.replaceChildren(...[...sec.options].map((o, n) => {
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(n === sec.selectedIndex)); b.textContent = o.text;
    b.addEventListener('click', () => { sec.selectedIndex = n; sec.dispatchEvent(new Event('change', { bubbles: true })); menu.open = false; ciz(); isaret(); });
    return b;
  }));
  ciz(); isaret();
  const kap = (sec.closest('label') ?? sec) as HTMLElement;
  kap.after(menu); kap.hidden = true;
}

/* Ortak dosya alanı: tarayıcının dile bağlı “Choose File” düğmesi yerine Türkçe düğme, seçilen dosyanın adı ve sürükle-bırak.
 * Kendi görünümü olan alanlara (.yp-birak, fotoğraf seçimi) dokunulmaz. Girdi aynı kalır: ad, zorunluluk ve dinleyiciler korunur. */
for (const girdi of document.querySelectorAll<HTMLInputElement>('main input[type="file"]:not([data-gorsel-sec])')) {
  if (girdi.closest('.yp-birak, .y-dosya')) continue;
  const kutu = document.createElement('span');
  kutu.className = 'y-dosya';
  girdi.before(kutu);
  const dugme = document.createElement('span');
  dugme.className = 'y-dosya__dugme'; dugme.setAttribute('aria-hidden', 'true');
  dugme.textContent = girdi.multiple ? 'Dosyaları seç' : 'Dosya seç';
  const ad = document.createElement('span');
  ad.className = 'y-dosya__ad'; ad.setAttribute('aria-live', 'polite');
  const yaz = () => {
    const d = [...(girdi.files ?? [])];
    ad.textContent = d.length > 1 ? `${d.length} dosya: ${d.map((x) => x.name).join(', ')}` : d[0]?.name ?? (girdi.multiple ? 'Dosya seçilmedi · buraya da bırakabilirsiniz' : 'Dosya seçilmedi');
    kutu.classList.toggle('is-secili', d.length > 0);
  };
  kutu.append(girdi, dugme, ad); yaz();
  girdi.addEventListener('change', yaz);
  girdi.form?.addEventListener('reset', () => setTimeout(yaz));
  kutu.addEventListener('dragover', (e) => { e.preventDefault(); kutu.classList.add('is-surukle'); });
  kutu.addEventListener('dragleave', () => kutu.classList.remove('is-surukle'));
  kutu.addEventListener('drop', (e) => {
    e.preventDefault(); kutu.classList.remove('is-surukle');
    const d = e.dataTransfer?.files; if (!d?.length) return;
    const aktar = new DataTransfer(); for (const x of [...d].slice(0, girdi.multiple ? d.length : 1)) aktar.items.add(x);
    girdi.files = aktar.files; girdi.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/* ---------- Üç noktalı menüler: dışarı tıklayınca / Esc ile kapanır ---------- */
document.addEventListener('click', (e) => {
  const hedef = e.target as Element;
  document.querySelectorAll<HTMLDetailsElement>('details.y-row-menu[open], details.y-tarih[open], details.y-ust-menu[open]').forEach((d) => {
    if (!d.contains(hedef) || (d.matches('.y-row-menu, .y-ust-menu') && hedef.closest('a'))) d.open = false;
  });
  const ac = hedef.closest<HTMLAnchorElement>('[data-ac]');
  const hedefDetay = ac && document.getElementById(ac.dataset.ac!);
  if (hedefDetay instanceof HTMLDetailsElement) { hedefDetay.open = true; hedefDetay.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll<HTMLDetailsElement>('details.y-row-menu[open], details.y-ust-menu[open]').forEach((d) => { d.open = false; });
});
/* Menü, tablonun kaydırılabilir kutusunun içinde kesilmesin ve tabloyu kaydırmasın:
 * açılınca ekrana sabitlenir; aşağıda yer yoksa yukarı doğru açılır. Sayfa kayınca kapanır. */
function satirMenusuKonumla(d: HTMLDetailsElement) {
  const menu = d.querySelector<HTMLElement>(':scope > div');
  const ozet = d.querySelector<HTMLElement>(':scope > summary');
  if (!menu || !ozet) return;
  if (!d.open) { menu.removeAttribute('style'); return; }
  // Konumlar ekran pikselinde hesaplanır; html zoom (panel ölçeği) altında style'a yazarken ölçeğe bölünür (QA-07)
  const z = olcek();
  Object.assign(menu.style, { position: 'fixed', top: '0px', left: '0px', right: 'auto', visibility: 'hidden', zIndex: '80', maxHeight: `${(innerHeight - 16) / z}px`, overflowY: 'auto' });
  const r = ozet.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  let sol = d.classList.contains('y-row-menu--sag') ? r.right - m.width : r.left;
  sol = Math.max(8, Math.min(sol, innerWidth - m.width - 8));
  let ust = r.bottom + 4;
  if (ust + m.height > innerHeight - 8 && r.top - m.height - 4 >= 8) ust = r.top - m.height - 4;
  ust = Math.max(8, Math.min(ust, innerHeight - m.height - 8));
  Object.assign(menu.style, { top: `${ust / z}px`, left: `${sol / z}px`, visibility: '' });
}
document.addEventListener('toggle', (e) => {
  if (e.target instanceof HTMLDetailsElement && e.target.classList.contains('y-row-menu')) satirMenusuKonumla(e.target);
}, true);
const satirMenuleriniKapat = (e: Event) => {
  document.querySelectorAll<HTMLDetailsElement>('details.y-row-menu[open]').forEach((d) => {
    if (!(e.target instanceof Node && d.contains(e.target))) d.open = false;
  });
};
addEventListener('scroll', satirMenuleriniKapat, { capture: true, passive: true });
addEventListener('resize', satirMenuleriniKapat, { passive: true });

/* ---------- Barkod okuyucu: panelde sipariş barkodu okutulunca sipariş açılır ---------- */
{
  let tampon = '';
  let son = 0;
  document.addEventListener('keydown', (e) => {
    if (!(e.target instanceof Element) || e.target.closest('input, textarea, select, [contenteditable="true"]') || e.ctrlKey || e.metaKey || e.altKey) return;
    const simdi = performance.now();
    if (simdi - son > 80) tampon = '';
    son = simdi;
    if (e.key === 'Enter') {
      const m = /^(?:AL)?(\d{6})-?(\d{4})$/i.exec(tampon.replace(/[*\s]/g, ''));
      tampon = '';
      if (m) { e.preventDefault(); location.href = '/yonetim/siparisler?tara=1&q=' + encodeURIComponent('AL' + m[1] + '-' + m[2]); }
      return;
    }
    if (e.key.length === 1) tampon = (tampon + e.key).slice(-30);
  });
}

/* ---------- Belge Oluştur penceresi: canlı önizleme ve indirme ---------- */
const belgeFormu = document.querySelector<HTMLFormElement>('[data-belge-form]');
if (belgeFormu) {
  const img = document.querySelector<HTMLImageElement>('[data-belge-onizleme]');
  const durum = document.querySelector<HTMLElement>('[data-belge-onizleme-durum]');
  const mevcutKutu = belgeFormu.querySelector<HTMLElement>('[data-belge-mevcut]');
  const fiyatSecenek = belgeFormu.querySelector<HTMLElement>('[data-fiyat-secenek]');
  let zamanlayici = 0;
  const guncelle = () => {
    const f = new FormData(belgeFormu);
    const tur = String(f.get('tur') ?? 'ozet');
    const secili = belgeFormu.querySelector<HTMLInputElement>('input[name="tur"]:checked');
    const mevcut = secili?.dataset.mevcut ?? '';
    if (mevcutKutu) {
      mevcutKutu.hidden = !mevcut;
      const no = mevcutKutu.querySelector('[data-belge-mevcut-no]');
      if (no) no.textContent = mevcut;
    }
    if (fiyatSecenek) fiyatSecenek.hidden = !(tur === 'ozet' || tur === 'fis');
    if (!img) return;
    const adres = '/yonetim/finans/belge?' + new URLSearchParams({
      onizle: '1', no: belgeFormu.dataset.no ?? '', tur, not: String(f.get('not') ?? ''),
      ...(f.get('fiyatGizle') && !fiyatSecenek?.hidden ? { fiyatGizle: '1' } : {}),
    });
    if (durum) durum.textContent = 'Önizleme hazırlanıyor…';
    img.classList.add('is-yukleniyor');
    img.onload = () => { img.classList.remove('is-yukleniyor'); if (durum) durum.textContent = 'Önizleme · belge numarası ve tarihi kayıt anında verilir'; };
    img.onerror = () => { img.classList.remove('is-yukleniyor'); if (durum) durum.textContent = 'Önizleme hazırlanamadı.'; };
    img.src = adres;
  };
  belgeFormu.addEventListener('change', () => { clearTimeout(zamanlayici); zamanlayici = window.setTimeout(guncelle, 150); });
  belgeFormu.addEventListener('input', (e) => {
    if ((e.target as Element).matches('textarea')) { clearTimeout(zamanlayici); zamanlayici = window.setTimeout(guncelle, 700); }
  });
  document.querySelectorAll('[data-y-dialog="belge-olustur"]').forEach((b) => b.addEventListener('click', guncelle));

  // İndir: dosyayı indir, ardından listeyi yenile (belge numarası ve durumu görünsün)
  belgeFormu.addEventListener('submit', async (e) => {
    const gonderen = (e as SubmitEvent).submitter as HTMLButtonElement | null;
    if (gonderen?.name === 'indir') return; // "Sadece kaydet" normal form gönderimi
    e.preventDefault();
    const dugme = belgeFormu.querySelector<HTMLButtonElement>('[data-belge-gonder]');
    if (dugme) { dugme.disabled = true; dugme.textContent = 'Hazırlanıyor…'; }
    try {
      const yanit = await fetch(belgeFormu.action, { method: 'POST', body: new FormData(belgeFormu) });
      const tur = yanit.headers.get('content-type') ?? '';
      if (yanit.ok && /pdf|zip/.test(tur)) {
        const baslik = yanit.headers.get('content-disposition') ?? '';
        const ad = decodeURIComponent(baslik.slice(baslik.indexOf("''") + 2) || 'belge.pdf');
        const url = URL.createObjectURL(await yanit.blob());
        const a = Object.assign(document.createElement('a'), { href: url, download: ad });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        const u = new URL(location.href);
        u.searchParams.set('ok', 'Belge hazır: ' + ad.replace(/\.pdf$/, ''));
        u.hash = 'belgeler';
        setTimeout(() => location.replace(u.href), 400);
        return;
      }
      location.href = yanit.url;
    } catch {
      bildirim('Belge oluşturulamadı. Bağlantınızı kontrol edip tekrar deneyin.', true);
      if (dugme) { dugme.disabled = false; dugme.textContent = 'Oluştur ve İndir'; }
    }
  });
}

/* ---------- Belge ayarları: canlı önizleme ---------- */
const ayarFormu = document.querySelector<HTMLFormElement>('[data-belge-ayar]');
if (ayarFormu) {
  const img = document.querySelector<HTMLImageElement>('[data-ayar-onizleme]');
  const tur = document.querySelector<HTMLSelectElement>('[data-ayar-onizleme-tur]');
  let z = 0;
  const yenile = () => {
    if (!img) return;
    const f = new FormData(ayarFormu);
    const p = new URLSearchParams({ onizle: '1', ayar: '1', tur: tur?.value ?? 'ozet' });
    for (const [k, v] of f) if (typeof v === 'string' && k !== 'islem' && k !== 'geri') p.set(k, v);
    img.classList.add('is-yukleniyor');
    img.onload = img.onerror = () => img.classList.remove('is-yukleniyor');
    img.src = '/yonetim/finans/belge?' + p;
  };
  ayarFormu.addEventListener('input', () => { clearTimeout(z); z = window.setTimeout(yenile, 500); });
  ayarFormu.addEventListener('change', () => { clearTimeout(z); z = window.setTimeout(yenile, 200); });
  tur?.addEventListener('change', yenile);
  document.querySelectorAll('[data-y-dialog="belge-ayar"]').forEach((b) => b.addEventListener('click', yenile));
  if (ayarFormu.closest('dialog')?.hasAttribute('open') || ayarFormu.closest('dialog')?.dataset.hataAc === '1') yenile();
}
